import json

import pytest
from fastapi.testclient import TestClient

from app import db, main, worker


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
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
