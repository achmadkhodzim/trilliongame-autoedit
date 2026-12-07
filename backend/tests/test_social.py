"""Caption runner: sweep picks, the runner's hands-off rule, regenerate and copy-log routes."""
# ruff: noqa: E501, E702, F811

import json

import pytest

from app import db, social
from tests.test_posts import L, _put, login, media, owner, ready_job, uploader  # noqa: F401

pytestmark = pytest.mark.real_auth

NOW = 1_800_000_000.0
DAY = 86400


def _job(i, status="done", age=1):
    return {"id": i, "status": status, "finished": NOW - age * DAY}


def _write(media, jid, **kw):
    d = media / "work" / jid
    d.mkdir(parents=True, exist_ok=True)
    (d / "social.json").write_text(json.dumps(kw), encoding="utf-8")


def test_prompt_version_read_from_engine():
    assert social.prompt_version() >= 1


def test_due_picks_unreported_recent_stale():
    jobs = [_job("a"), _job("b"), _job("c", age=40), _job("d", status="running"), _job("e"), _job("f")]
    reports = {"b": {"shopee": {}}, "e": {"shopee": {}, "tiktok": {}}}
    versions = {"b": 0, "f": 3}
    got = social.due(jobs, lambda i: reports.get(i, {}), versions.get, 3, NOW)
    assert got == [("a", ["tiktok", "shopee"]), ("b", ["tiktok"])]


def test_due_caps_the_batch():
    jobs = [_job(f"j{i}") for i in range(10)]
    got = social.due(jobs, lambda i: {}, lambda i: None, 1, NOW)
    assert len(got) == social.SWEEP_MAX


def test_run_one_skips_busy_job_and_never_touches_the_row(media):
    db.insert_job(id="q1", video="t.mp4", status="queued")
    db.insert_job(id="d1", video="t.mp4", status="done", ready=1.0, progress=1.0)
    calls = []
    social.run_one("q1", calls.append)
    assert calls == []
    before = db.get_job("d1")
    social.run_one("d1", calls.append)
    assert calls == [["step", "social", "--job", "d1"]]
    assert db.get_job("d1") == before

    def boom(args):
        raise RuntimeError("engine down")
    social.run_one("d1", boom)  # swallowed
    assert "d1" not in social._pending


def test_regenerate_route_queues_ai_for_all_platforms(uploader, ready_job, media, monkeypatch):
    monkeypatch.setattr(social._wake, "set", lambda: None)
    r = uploader.post(f"/api/jobs/{ready_job}/social")
    assert r.status_code == 200 and r.json() == {"pending": True}
    req = json.loads((media / "work" / ready_job / "social_request.json").read_text(encoding="utf-8"))
    assert req == {"mode": "ai", "platforms": ["tiktok", "shopee"]}
    social._pending.pop(ready_job, None)
    db.update_job(ready_job, status="running")
    r = uploader.post(f"/api/jobs/{ready_job}/social")
    assert r.status_code == 409 and r.json()["code"] == "social_not_done"


def test_regenerate_route_refuses_talent(media, ready_job):
    from fastapi.testclient import TestClient

    from app import users
    from app.main import app
    users.create_user("tia", "rahasia123", "talent")
    c = TestClient(app)
    assert c.post("/api/login", json={"username": "tia", "password": "rahasia123"}).status_code == 200
    assert c.post(f"/api/jobs/{ready_job}/social").status_code == 403
    assert c.post(f"/api/jobs/{ready_job}/social/copied", json={"platform": "tiktok", "text": "x"}).status_code == 403


def test_copied_route_logs_edited_flag(uploader, ready_job, media):
    _write(media, ready_job, prompt_version=2, model="qwen",
           platforms={"tiktok": {"text": "A", "source": "ai"}})
    r = uploader.post(f"/api/jobs/{ready_job}/social/copied", json={"platform": "tiktok", "text": "A"})
    assert r.status_code == 200 and r.json() == {"edited": False}
    assert uploader.post(f"/api/jobs/{ready_job}/social/copied", json={"platform": "tiktok", "text": "A!"}).json() == {"edited": True}
    assert uploader.post(f"/api/jobs/{ready_job}/social/copied", json={"platform": "tiktok", "text": "x" * 5001}).status_code == 422
    lines = [json.loads(x) for x in (media / "logs" / "social_copies.jsonl").read_text(encoding="utf-8").splitlines()]
    assert len(lines) == 2 and lines[1]["edited"] is True
    assert lines[0]["username"] == "rina" and lines[0]["user"] and lines[0]["job"] == ready_job
    assert (lines[0]["platform"], lines[0]["source"], lines[0]["model"], lines[0]["prompt_version"], lines[0]["text"]) == ("tiktok", "ai", "qwen", 2, "A")
    assert {"video_id", "product", "t"} <= lines[0].keys()


def test_upload_list_carries_social(uploader, ready_job, media):
    _write(media, ready_job, prompt_version=1, model="m", mode="ai",
           platforms={"tiktok": {"text": "Halo", "source": "ai"}})
    v = next(v for v in uploader.get("/api/upload").json()["videos"] if v["id"] == ready_job)
    assert v["social"]["platforms"]["tiktok"]["text"] == "Halo" and v["social"]["pending"] is False


def test_request_while_running_runs_again_with_the_ai_request(media):
    db.insert_job(id="d2", video="t.mp4", status="done")
    social._pending.clear()
    seen = []

    def run(args):
        seen.append(json.loads((media / "work" / "d2" / "social_request.json").read_text(encoding="utf-8")))
        if len(seen) == 1:  # a click arrives while the engine runs
            social.request("d2", "ai", ["tiktok", "shopee"])
    social.request("d2", None, ["tiktok"])
    social.run_one("d2", run)
    assert social._pending == {"d2": "queued"}
    assert social._next() == "d2"
    social.run_one("d2", run)
    assert seen[1] == {"mode": "ai", "platforms": ["tiktok", "shopee"]}
    assert social._pending == {}


def test_sweep_keeps_a_waiting_request(media, monkeypatch):
    db.insert_job(id="d3", video="t.mp4", status="done", finished=__import__("time").time())
    social._pending.clear()
    social.request("d3", "ai", ["tiktok", "shopee"])
    social._pending.clear()  # e.g. the job was busy and skipped
    social._sweep()
    req = json.loads((media / "work" / "d3" / "social_request.json").read_text(encoding="utf-8"))
    assert req["mode"] == "ai" and social._pending == {"d3": "queued"}
    social._pending.clear()
