"""Jobs whose covers were picked for an old product are listed, and redone on request."""

import json

import pytest

from app import db, stale_covers, worker


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    monkeypatch.setattr(worker, "wake", lambda: None)
    monkeypatch.setattr(worker, "set_skip_review", lambda *a, **k: None)


def _job(jid, now, found, status="done"):
    db.insert_job(id=jid, video=f"{jid}.mp4", product_name=now, status=status)
    d = stale_covers.work_dir() / jid
    d.mkdir(parents=True)
    (d / "job.json").write_text(json.dumps({"product": now}))
    (d / "edl.json").write_text("{}")
    if found is not None:
        (d / "products.json").write_text(json.dumps({"product": found}))
    return d


def test_lists_only_stale(media):
    _job("same", "Rider Vest", " Rider Vest ")
    _job("old", "Rider Vest", "Sunsilk")
    _job("nofile", "Rider Vest", None)
    _job("running", "Rider Vest", "Sunsilk", status="running")
    assert stale_covers.stale_jobs() == [
        {"id": "old", "product_name": "Rider Vest", "detected_for": "Sunsilk"}]


def test_redo_queues_from_captions(media, capsys):
    d = _job("old", "Rider Vest", "Sunsilk")
    _job("same", "A", "A")
    (d / "cover.json").write_text("{}")
    assert stale_covers.main(["--redo", "old", "same", "nope"]) == 0
    assert not (d / "products.json").exists() and not (d / "cover.json").exists()
    j = db.get_job("old")
    assert j["status"] == "queued" and j["from_step"] == "captions"
    assert db.get_job("same")["status"] == "done"
    assert capsys.readouterr().out.count("warning") == 2


def test_listing_changes_nothing(media, capsys):
    d = _job("old", "Rider Vest", "Sunsilk")
    assert stale_covers.main([]) == 0
    out = capsys.readouterr().out
    assert "old  Rider Vest  (covers picked for: Sunsilk)" in out and "1 job(s)" in out
    assert (d / "products.json").exists() and db.get_job("old")["status"] == "done"


def _post(jid):
    with db.conn() as c:
        c.execute("INSERT INTO posts (job_id, platform, video_url, reported_by, reported_at) "
                  "VALUES (?,?,?,?,?)", (jid, "tiktok", "https://t.test/v", 1, 1))


def test_posted_stale_job_is_listed_but_never_redone(media, capsys):
    d = _job("old", "Rider Vest", "Sunsilk")
    _post("old")
    assert stale_covers.main(["--redo", "old"]) == 0
    out = capsys.readouterr().out
    assert "old  Rider Vest  (covers picked for: Sunsilk) [posted]" in out
    assert "warning" in out
    assert (d / "products.json").exists() and db.get_job("old")["status"] == "done"
