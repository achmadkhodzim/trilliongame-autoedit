import json
import time

from app import cover_more, db


def _job(tmp_path, monkeypatch, jid="j1", status="done", n=3):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    db.init()
    d = tmp_path / "work" / jid
    d.mkdir(parents=True)
    covers = [str(tmp_path / f"{jid}_thumb{k}.jpg") for k in range(1, n + 1)]
    (d / "summary.json").write_text(json.dumps({"thumbnails": covers}), encoding="utf-8")
    db.insert_job(id=jid, video=str(tmp_path / "take.mp4"), status=status, product_id="P1",
                  created=1000, thumbnails=json.dumps(covers))
    cover_more._state.clear()
    return d


def _wait(jid):
    for _ in range(300):
        if cover_more.status(jid)["state"] != "making":
            return
        time.sleep(0.01)


def test_more_covers_run_the_engine_and_the_job_gets_the_new_covers(tmp_path, monkeypatch):
    d = _job(tmp_path, monkeypatch)
    calls = []

    def run(args, timeout):
        calls.append(args)
        covers = [str(tmp_path / f"j1_thumb{k}.jpg") for k in range(1, 7)]
        (d / "summary.json").write_text(json.dumps({"thumbnails": covers}), encoding="utf-8")
        return {"added": 3, "total": 6}

    assert cover_more.start("j1", run=run) is True
    _wait("j1")
    assert calls == [["more-covers", "--job", "j1"]]
    assert cover_more.status("j1") == {"state": "done", "added": 3, "total": 6, "error": None}
    assert len(db.get_job("j1")["thumbnails"]) == 6
    assert db.get_job("j1")["status"] == "done"  # nothing else about the job changes


def test_no_new_moments_left_says_so(tmp_path, monkeypatch):
    _job(tmp_path, monkeypatch)
    cover_more.start("j1", run=lambda args, timeout: {"added": 0, "total": 3})
    _wait("j1")
    assert cover_more.status("j1")["added"] == 0


def test_a_failure_is_reported(tmp_path, monkeypatch):
    _job(tmp_path, monkeypatch)

    def run(args, timeout):
        raise RuntimeError("ValueError: no frames")

    cover_more.start("j1", run=run)
    _wait("j1")
    assert cover_more.status("j1") == {"state": "failed", "added": None, "total": None,
                                       "error": "no frames"}


def test_only_finished_jobs_and_one_search_at_a_time(tmp_path, monkeypatch):
    _job(tmp_path, monkeypatch, "busy", status="running")
    assert cover_more.start("busy", run=lambda *a, **k: {}) is False
    _job(tmp_path, monkeypatch, "j2")
    gate = []

    def slow(args, timeout):
        while not gate:
            time.sleep(0.01)
        return {"added": 3, "total": 6}

    assert cover_more.start("j2", run=slow) is True
    assert cover_more.start("j2", run=slow) is False  # already searching
    gate.append(1)
    _wait("j2")


def test_the_route_refuses_a_video_still_being_edited(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app

    _job(tmp_path, monkeypatch, "busy", status="running")
    r = TestClient(app).post("/api/jobs/busy/covers/more")
    assert r.status_code == 409 and r.json()["code"] == "covers_busy"
    assert TestClient(app).get("/api/jobs/busy/covers/more").json()["state"] == "idle"


def test_a_chosen_extra_cover_gone_after_a_re_render_falls_back_to_the_first(tmp_path, monkeypatch):
    from app import worker

    _job(tmp_path, monkeypatch, "j1", n=3)  # the re-render left 3 covers
    db.update_job("j1", chosen_thumb=4)  # cover 5, from Find other covers
    worker.sync_from_summary("j1", status="done")
    assert db.get_job("j1")["chosen_thumb"] is None
    db.update_job("j1", chosen_thumb=2)
    worker.sync_from_summary("j1", status="done")
    assert db.get_job("j1")["chosen_thumb"] == 2
