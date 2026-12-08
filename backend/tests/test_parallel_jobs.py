import threading
import time

import pytest
from fastapi.testclient import TestClient

from app import db, worker


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    worker._active.clear()
    yield tmp_path.resolve()
    worker._active.clear()


@pytest.fixture
def fake_runs(monkeypatch):
    """run_job stand-in that holds each edit until the test lets it finish."""
    gate: dict[str, threading.Event] = {}
    running: set[str] = set()
    peak = [0]
    lock = threading.Lock()

    def run_job(j):
        with lock:
            running.add(j["id"])
            peak[0] = max(peak[0], len(running))
        gate.setdefault(j["id"], threading.Event()).wait(5)
        with lock:
            running.discard(j["id"])
        db.update_job(j["id"], status="done")

    monkeypatch.setattr(worker, "run_job", run_job)
    return {"gate": gate, "running": running, "peak": peak}


def _queue(media, *ids):
    for i, jid in enumerate(ids):
        db.insert_job(id=jid, video=str(media / f"{jid}.mp4"), status="queued",
                      product_id="P1", created=1000 + i)


def _wait(cond, sec=3.0):
    end = time.monotonic() + sec
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


def test_two_at_a_time_starts_the_two_oldest(media, fake_runs):
    db.set_setting("parallel_jobs", 2)
    _queue(media, "a", "b", "c")
    assert worker.dispatch() == ["a", "b"]
    assert _wait(lambda: fake_runs["running"] == {"a", "b"})
    assert worker.dispatch() == []  # both slots busy: c waits
    fake_runs["gate"].setdefault("a", threading.Event()).set()
    assert _wait(lambda: "a" not in worker._active)
    assert worker.dispatch() == ["c"]
    for e in ("b", "c"):
        fake_runs["gate"].setdefault(e, threading.Event()).set()
    assert _wait(lambda: not worker._active)
    assert fake_runs["peak"][0] == 2


def test_one_at_a_time_when_set_to_one(media, fake_runs):
    db.set_setting("parallel_jobs", 1)
    _queue(media, "a", "b")
    assert worker.dispatch() == ["a"]
    assert worker.dispatch() == []
    fake_runs["gate"].setdefault("a", threading.Event()).set()
    assert _wait(lambda: not worker._active)


def test_a_running_edit_is_never_started_twice(media, fake_runs):
    db.set_setting("parallel_jobs", 3)
    _queue(media, "a")
    assert worker.dispatch() == ["a"]
    assert worker.dispatch() == []  # still queued in the db for a moment, but already taken
    fake_runs["gate"].setdefault("a", threading.Event()).set()
    assert _wait(lambda: not worker._active)


def test_the_setting_defaults_to_two_and_stays_within_one_to_three(media):
    assert worker.parallel_jobs() == 2
    db.set_setting("parallel_jobs", 9)
    assert worker.parallel_jobs() == 3
    db.set_setting("parallel_jobs", 0)
    assert worker.parallel_jobs() == 1


def test_cancel_stops_only_that_edit(media, monkeypatch):
    killed = []

    class Proc:
        def __init__(self, pid):
            self.pid = pid

        def poll(self):
            return None

        def kill(self):
            killed.append(self.pid)

    monkeypatch.setattr(worker.os, "name", "posix")
    worker._procs.update(a=Proc(1), b=Proc(2))
    try:
        assert worker.kill("b") is True
        assert killed == [2]
    finally:
        worker._procs.clear()
        worker._cancel.discard("b")


def test_settings_page_reads_and_saves_edits_at_once(media, monkeypatch):
    from app import main

    monkeypatch.setattr(main, "_gpu", lambda: None)
    c = TestClient(main.app)
    assert c.get("/api/settings").json()["parallel_jobs"] == 2
    assert c.put("/api/settings", json={"parallel_jobs": 3}).json()["parallel_jobs"] == 3
    assert worker.parallel_jobs() == 3
    assert c.put("/api/settings", json={"parallel_jobs": 4}).status_code == 422


def test_a_quick_re_render_goes_before_new_edits_waiting(media, fake_runs):
    """A review fix (re-run from the edit plan on) starts before full edits queued earlier; a
    re-run that transcribes or detects again keeps its place."""
    db.set_setting("parallel_jobs", 1)
    _queue(media, "new1", "new2", "redo_all", "fix")
    db.update_job("redo_all", from_step="transcribe")
    db.update_job("fix", from_step="edl")
    order = [j["id"] for j in worker.queue_order(db.queued_jobs())]
    assert order == ["fix", "new1", "new2", "redo_all"]
    assert worker.dispatch() == ["fix"]
    fake_runs["gate"].setdefault("fix", threading.Event()).set()
    assert _wait(lambda: not worker._active)
    assert worker.dispatch() == ["new1"]
    fake_runs["gate"].setdefault("new1", threading.Event()).set()
    assert _wait(lambda: not worker._active)
