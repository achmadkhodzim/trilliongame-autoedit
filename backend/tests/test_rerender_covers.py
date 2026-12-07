"""A new cover title re-renders the covers of the product's videos that are not posted yet."""

import time

import pytest
from fastapi.testclient import TestClient

from app import db, main, products


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    monkeypatch.setattr(main.worker, "wake", lambda: None)
    return tmp_path.resolve()


def _done(media, jid: str, pid: str | None) -> None:
    (media / "work" / jid).mkdir(parents=True)
    (media / "work" / jid / "cover.json").write_text("{}", encoding="utf-8")
    (media / "work" / jid / "job.json").write_text("{}", encoding="utf-8")
    db.insert_job(id=jid, video=f"{jid}.mp4", status="done", product_id=pid)


def test_rerender_covers_skips_posted_videos(media):
    p = products.save({"name": "Rider Vest"})
    for jid in ("fresh", "posted"):
        _done(media, jid, p["id"])
    _done(media, "other", None)
    db.insert_job(id="busy", video="busy.mp4", status="running", product_id=p["id"])
    with db.conn() as c:
        c.execute("INSERT INTO posts (job_id, platform, video_url, reported_by, reported_at) "
                  "VALUES (?,?,?,?,?)",
                  ("posted", "shopee", "https://shopee.co.id/v/1", "u", time.time()))

    r = TestClient(main.app).post(f"/api/products/{p['id']}/rerender-covers")

    assert r.status_code == 200, r.text
    assert r.json() == {"queued": 1, "posted": 1}
    fresh = db.get_job("fresh")
    assert (fresh["status"], fresh["from_step"]) == ("queued", "cover")
    assert db.get_job("posted")["status"] == "done"
    assert db.get_job("other")["status"] == "done"
    assert db.get_job("busy")["status"] == "running"
