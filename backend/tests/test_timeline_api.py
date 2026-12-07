import json

import pytest
from fastapi.testclient import TestClient

from app import db, main, worker


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    d = tmp_path.resolve() / "work" / "j1"
    d.mkdir(parents=True)
    (d / "job.json").write_text("{}", encoding="utf-8")
    st = {"job": {"id": "j1", "status": "done", "video": "take.mp4", "output": None},
          "updates": [], "calls": [], "engine": {"changed": False, "hook_changed": False}}
    monkeypatch.setattr(db, "get_job", lambda jid: dict(st["job"]) if jid == "j1" else None)
    monkeypatch.setattr(db, "update_job", lambda jid, **f: st["updates"].append(f))
    monkeypatch.setattr(worker, "wake", lambda: None)

    def run(args, timeout=0):
        st["calls"].append(args)
        return st["engine"]

    monkeypatch.setattr(worker, "run_engine_sync", run)
    st["dir"] = d
    st["client"] = TestClient(main.app)
    return st


def test_save_is_refused_while_running(env):
    env["job"]["status"] = "running"
    r = env["client"].post("/api/jobs/j1/timeline", json={"keep": [[0, 1]]})
    assert r.status_code == 409 and env["calls"] == []


def test_unchanged_save_queues_nothing(env):
    r = env["client"].post("/api/jobs/j1/timeline", json={"keep": [[0, 1]]})
    assert r.status_code == 200 and r.json()["changed"] is False
    assert env["updates"] == [] and not (env["dir"] / "skip_review.json").exists()
    assert env["calls"][0][:2] == ["timeline-save", "--job"]


def test_changed_save_skips_review_and_queues_from_edl(env):
    env["engine"] = {"changed": True, "hook_changed": False}
    r = env["client"].post("/api/jobs/j1/timeline", json={"keep": [[0, 1]], "hook_off": True})
    assert r.status_code == 200 and r.json()["changed"] is True
    assert (env["dir"] / "skip_review.json").exists()
    assert json.loads((env["dir"] / "timeline_target.json").read_text())["keep"] == [[0, 1]]
    assert "--hook-off" in env["calls"][0]
    assert env["updates"][0]["from_step"] == "edl" and env["updates"][0]["status"] == "queued"


def test_hook_change_queues_from_hook(env):
    env["engine"] = {"changed": True, "hook_changed": True}
    env["client"].delete("/api/jobs/j1/timeline")
    assert env["calls"][0][0] == "timeline-reset"
    assert env["updates"][0]["from_step"] == "hook"


def test_removing_a_timeline_fix_skips_review(env):
    fx = {"notes": [], "items": [{"id": "t1", "kind": "cut", "by": "timeline"}]}
    (env["dir"] / "fixes.json").write_text(json.dumps(fx), encoding="utf-8")
    r = env["client"].delete("/api/jobs/j1/fixes/t1")
    assert r.status_code == 200
    assert (env["dir"] / "skip_review.json").exists()
    assert env["updates"][0]["from_step"] == "edl"


def test_timeline_data_needs_a_cut(env):
    assert env["client"].get("/api/jobs/j1/timeline-data").status_code == 409


def test_preview_is_served_with_range(env, tmp_path):
    src = tmp_path / "take.mp4"
    src.write_bytes(b"s")
    d = env["dir"]
    (d / "probe.json").write_text(json.dumps({"path": str(src)}), encoding="utf-8")
    (d / "preview.mp4").write_bytes(bytes(range(250)) * 4)
    (d / "preview.json").write_text(json.dumps({"mtime": src.stat().st_mtime}), encoding="utf-8")
    r = env["client"].get("/api/jobs/j1/preview", headers={"Range": "bytes=0-99"})
    assert r.status_code == 206 and len(r.content) == 100


def test_engine_failure_is_502_and_queues_nothing(env, monkeypatch):
    def boom(args, timeout=0):
        raise RuntimeError("boom")

    monkeypatch.setattr(worker, "run_engine_sync", boom)
    r = env["client"].post("/api/jobs/j1/timeline", json={"keep": [[0, 1]]})
    assert r.status_code == 502 and "boom" in r.json()["detail"]
    assert env["updates"] == [] and not (env["dir"] / "skip_review.json").exists()


def test_run_started_during_engine_call_is_409(env, monkeypatch):
    env["engine"] = {"changed": True, "hook_changed": False}
    seq = iter([{"id": "j1", "status": "done"}, {"id": "j1", "status": "running"}])
    monkeypatch.setattr(db, "get_job", lambda jid: next(seq))
    r = env["client"].post("/api/jobs/j1/timeline", json={"keep": [[0, 1]]})
    assert r.status_code == 409
    assert env["updates"] == [] and not (env["dir"] / "skip_review.json").exists()


# ---- skip_review.json never outlives the run it was written for ----

def _marker(env):
    return env["dir"] / "skip_review.json"


def test_an_unrelated_rerun_removes_a_stale_skip_review_marker(env):
    _marker(env).write_text("{}", encoding="utf-8")
    r = env["client"].post("/api/jobs/j1/rerun", json={"from_step": "edl"})
    assert r.status_code == 200 and not _marker(env).exists()


def test_a_note_fix_removal_removes_a_stale_skip_review_marker(env):
    fx = {"notes": [], "items": [{"id": "n1", "kind": "cut", "src": [1, 2]}]}
    (env["dir"] / "fixes.json").write_text(json.dumps(fx), encoding="utf-8")
    _marker(env).write_text("{}", encoding="utf-8")
    env["client"].delete("/api/jobs/j1/fixes/n1")
    assert not _marker(env).exists() and env["updates"][0]["from_step"] == "trim"


def test_canceling_a_queued_timeline_run_removes_the_marker(env):
    env["engine"] = {"changed": True, "hook_changed": False}
    env["client"].post("/api/jobs/j1/timeline", json={"keep": [[0, 1]]})
    assert _marker(env).exists()
    env["job"]["status"] = "queued"
    env["client"].post("/api/jobs/j1/cancel")
    assert not _marker(env).exists()


@pytest.mark.parametrize("outcome", ["failed", "canceled", "done"])
def test_the_worker_removes_the_marker_when_a_run_ends(env, monkeypatch, outcome):
    from app import notify
    from app import templates as tpl

    class Proc:
        returncode = 1 if outcome == "failed" else 0

    monkeypatch.setattr(tpl, "write_job_template", lambda d, t: (d / "t.yaml", None))
    monkeypatch.setattr(worker, "_patch_job_json", lambda *a: None)
    monkeypatch.setattr(worker, "_popen", lambda args, out: Proc())
    monkeypatch.setattr(worker, "_stream", lambda jid, proc, log: ["boom"])
    monkeypatch.setattr(notify, "job_finished", lambda j: None)
    if outcome == "canceled":
        worker._cancel.add("j1")
    _marker(env).write_text("{}", encoding="utf-8")
    worker.run_job({"id": "j1", "template": "default", "from_step": "edl"})
    assert not _marker(env).exists()
    assert env["updates"][-1].get("status") == outcome


# ---- a run that starts during the engine call: fixes.json is put back ----

def test_409_after_the_engine_call_puts_fixes_back(env, monkeypatch):
    fx = env["dir"] / "fixes.json"
    fx.write_text('{"items": []}', encoding="utf-8")
    before = fx.stat().st_mtime_ns

    def run(args, timeout=0):
        fx.write_text('{"items": [{"id": "t", "by": "timeline"}]}', encoding="utf-8")
        return {"changed": True, "hook_changed": False}

    monkeypatch.setattr(worker, "run_engine_sync", run)
    seq = iter([{"id": "j1", "status": "done"}, {"id": "j1", "status": "queued"}])
    monkeypatch.setattr(db, "get_job", lambda jid: next(seq))
    r = env["client"].post("/api/jobs/j1/timeline", json={"keep": [[0, 1]]})
    assert r.status_code == 409 and env["updates"] == []
    assert fx.read_text(encoding="utf-8") == '{"items": []}'
    assert fx.stat().st_mtime_ns == before


def test_409_after_the_engine_call_removes_a_fixes_file_it_created(env, monkeypatch):
    fx = env["dir"] / "fixes.json"

    def run(args, timeout=0):
        fx.write_text('{"items": []}', encoding="utf-8")
        return {"changed": True, "hook_changed": True}

    monkeypatch.setattr(worker, "run_engine_sync", run)
    seq = iter([{"id": "j1", "status": "done"}, {"id": "j1", "status": "running"}])
    monkeypatch.setattr(db, "get_job", lambda jid: next(seq))
    r = env["client"].delete("/api/jobs/j1/timeline")
    assert r.status_code == 409 and not fx.exists() and not _marker(env).exists()


# ---- the kept ranges are validated ----

@pytest.mark.parametrize("body", [
    '{"keep": [[0, 1, 2]]}', '{"keep": [[1]]}', '{"keep": [[2, 1]]}', '{"keep": [[1, 1]]}',
    '{"keep": [[0, NaN]]}', '{"keep": [[0, Infinity]]}', '{"keep": [["a", 1]]}',
])
def test_bad_kept_ranges_are_422(env, body):
    r = env["client"].post("/api/jobs/j1/timeline", content=body,
                           headers={"content-type": "application/json"})
    assert r.status_code == 422 and env["calls"] == []


# ---- a note fix only trims a timeline hand edit ----

def test_a_note_cut_keeps_the_rest_of_a_timeline_put_back(env):
    fx = {"notes": [], "items": [{"id": "tr", "kind": "restore", "src": [10.0, 13.0],
                                  "text": "", "new_text": None, "label": "x",
                                  "by": "timeline"}]}
    (env["dir"] / "fixes.json").write_text(json.dumps(fx), encoding="utf-8")
    prop = {"note": "cut that", "fixes": [{"id": "n1", "kind": "cut", "src": [11.0, 11.5],
                                           "text": "eh", "new_text": None, "label": "Cut"}]}
    (env["dir"] / "note_fixes.json").write_text(json.dumps(prop), encoding="utf-8")
    _marker(env).write_text("{}", encoding="utf-8")
    r = env["client"].post("/api/jobs/j1/fixes/apply", json={"ids": ["n1"]})
    assert r.status_code == 200
    items = json.loads((env["dir"] / "fixes.json").read_text(encoding="utf-8"))["items"]
    assert [(i["kind"], i["src"], i.get("by")) for i in items] == [
        ("restore", [10.0, 11.0], "timeline"), ("restore", [11.5, 13.0], "timeline"),
        ("cut", [11.0, 11.5], None)]
    assert not _marker(env).exists() and env["updates"][0]["from_step"] == "trim"


def test_words_only_save_queues_from_captions(env):
    env["engine"] = {"changed": True, "hook_changed": False, "from_step": "captions"}
    cap = [{"s": 1.0, "e": 1.4, "text": "Octarine"}]
    r = env["client"].post("/api/jobs/j1/timeline", json={"keep": [[0, 1]], "captions": cap})
    assert r.status_code == 200
    assert json.loads((env["dir"] / "timeline_target.json").read_text())["captions"] == cap
    assert env["updates"][0]["from_step"] == "captions"


@pytest.mark.parametrize("cap", [{"s": 1.0, "e": 1.4, "text": "  "},
                                 {"s": 1.0, "e": 1.4, "text": "x" * 41},
                                 {"s": 1.0, "e": float("nan"), "text": "a"}])
def test_bad_caption_edits_are_refused(env, cap):
    body = json.dumps({"keep": [[0, 1]], "captions": [cap]})  # NaN as JSON allows it
    r = env["client"].post("/api/jobs/j1/timeline", content=body,
                           headers={"content-type": "application/json"})
    assert r.status_code == 422 and env["calls"] == []


def test_removing_a_timeline_caption_edit_rerenders_from_captions(env):
    fx = {"notes": [], "items": [{"id": "c1", "kind": "caption", "by": "timeline"}]}
    (env["dir"] / "fixes.json").write_text(json.dumps(fx), encoding="utf-8")
    assert env["client"].delete("/api/jobs/j1/fixes/c1").status_code == 200
    assert env["updates"][0]["from_step"] == "captions"


def test_cut_parts_needs_a_cut(env):
    assert env["client"].get("/api/jobs/j1/cut-parts").status_code == 409


def test_cut_parts_runs_engine_and_adds_state(env):
    (env["dir"] / "edl.json").write_text("{}", encoding="utf-8")
    env["engine"] = {"parts": [], "keep": [[0, 1]]}
    r = env["client"].get("/api/jobs/j1/cut-parts")
    assert r.status_code == 200 and env["calls"][0] == ["cut-parts", "--job", "j1"]
    body = r.json()
    assert body["busy"] is False and body["preview"]["state"] == "no_source"


def test_preview_status_does_not_start_one(env):
    r = env["client"].get("/api/jobs/j1/preview/status")
    assert r.status_code == 200 and r.json()["state"] == "no_source" and env["calls"] == []


def test_verdicts_are_saved_by_the_engine(env):
    env["engine"] = {"saved": 1, "items": 1}
    item = {"src": [1.0, 2.0], "text": "x", "kind": "retake", "by": "ai", "origin": "cut",
            "verdict": "right"}
    r = env["client"].post("/api/jobs/j1/verdicts", json={"items": [item]})
    assert r.status_code == 200 and r.json()["saved"] == 1
    args = env["calls"][0]
    assert args[:3] == ["verdict-save", "--job", "j1"] and "--user" in args
    sent = json.loads((env["dir"] / "verdicts_new.json").read_text())
    assert sent["items"][0]["verdict"] == "right" and env["updates"] == []


@pytest.mark.parametrize("items", [
    [],
    [{"src": [2.0, 1.0], "origin": "cut", "verdict": "right"}],
    [{"src": [1.0], "origin": "cut", "verdict": "right"}],
    [{"src": [1.0, 2.0], "origin": "cut", "verdict": "maybe"}],
    [{"src": [1.0, 2.0], "origin": "other", "verdict": "right"}],
])
def test_bad_verdicts_are_422(env, items):
    r = env["client"].post("/api/jobs/j1/verdicts", json={"items": items})
    assert r.status_code == 422 and env["calls"] == []


def test_uploader_may_save_verdicts():
    from app import access
    assert access.allowed("POST", "/api/jobs/{jid}/verdicts", "uploader")
    assert not access.allowed("POST", "/api/jobs/{jid}/verdicts", "talent")
