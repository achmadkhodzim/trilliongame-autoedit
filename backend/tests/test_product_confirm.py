"""A product a person chose is marked confirmed; confirmed takes become reference crops."""

import json

import pytest
from fastapi.testclient import TestClient

from app import db, main, products, worker


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    monkeypatch.setattr(worker, "wake", lambda: None)
    monkeypatch.setattr(worker, "set_meta_product", lambda *a, **k: None)
    saved: list[str] = []
    monkeypatch.setattr(worker, "save_crops_soon", saved.append)
    return saved


def _two_products():
    return products.save({"name": "Sunsilk Shampoo"}), products.save({"name": "Rider Vest"})


def test_change_product_redoes_detect(media, monkeypatch):
    p1, p2 = _two_products()
    db.insert_job(id="j", video="j.mp4", product_id=p1["id"], product_name=p1["name"],
                  status="done", match_info={"source": "text"})
    d = main.work_dir() / "j"
    d.mkdir(parents=True)
    (d / "edl.json").write_text("{}")
    (d / "products.json").write_text("{}")
    queued = []
    monkeypatch.setattr(main, "_queue_job", lambda jid, step, *a, **k: queued.append((jid, step)))
    r = TestClient(main.app).post("/api/jobs/j/change-product", json={"product": p2["id"]})
    assert r.status_code == 200, r.text
    assert not (d / "products.json").exists()
    assert queued == [("j", "captions")]
    assert db.get_job("j")["match_info"] == {"source": "text", "confirmed": True}


def test_set_product_marks_confirmed(media):
    p1, _ = _two_products()
    db.insert_job(id="j", video="j.mp4", status="needs_product",
                  match_info={"guess": {"name": "x"}})
    r = TestClient(main.app).post("/api/jobs/j/product", json={"product": p1["id"]})
    assert r.status_code == 200, r.text
    mi = db.get_job("j")["match_info"]
    assert mi["confirmed"] is True and mi["guess"] == {"name": "x"}


def test_ready_saves_crops(media):
    db.insert_job(id="j", video="j.mp4", status="done")
    c = TestClient(main.app)
    assert c.post("/api/jobs/j/ready", json={"ready": True}).status_code == 200
    assert media == ["j"]
    c.post("/api/jobs/j/ready", json={"ready": False})
    assert media == ["j"]


def test_download_saves_crops(media, monkeypatch, tmp_path):
    from app import downloads, posts

    db.insert_job(id="j", video="j.mp4", status="done", account_id="A0001")
    f = tmp_path / "d.mp4"  # inside MEDIA_ROOT
    f.write_bytes(b"x" * 100)
    monkeypatch.setattr(downloads, "file_path", lambda jid: f)
    monkeypatch.setattr(posts, "record_download", lambda *a: None)
    c = TestClient(main.app)
    r = c.get("/api/jobs/j/download-file", headers={"Range": "bytes=10-"})
    assert r.status_code in (200, 206)
    assert media == []
    assert c.get("/api/jobs/j/download-file").status_code == 200
    assert media == ["j"]


def _finish(jid, monkeypatch, tmp_path):
    (main.work_dir() / jid).mkdir(parents=True, exist_ok=True)
    (main.work_dir() / jid / "job.json").write_text(json.dumps({}))
    monkeypatch.setattr(worker, "_popen", lambda *a, **k: type("P", (), {
        "returncode": 0})())
    monkeypatch.setattr(worker, "_stream", lambda *a: [])
    monkeypatch.setattr(worker.tpl, "write_job_template", lambda *a: (tmp_path / "t.json", None))
    monkeypatch.setattr(worker, "sync_from_summary", lambda *a, **k: None)
    monkeypatch.setattr(worker.notify, "job_finished", lambda *a: None)
    worker.run_job(db.get_job(jid))


def test_finished_confirmed_job_saves_crops(media, monkeypatch, tmp_path):
    db.insert_job(id="a", video="a.mp4", status="queued", match_info={"confirmed": True})
    db.insert_job(id="b", video="b.mp4", status="queued", match_info={"source": "text"})
    _finish("a", monkeypatch, tmp_path)
    _finish("b", monkeypatch, tmp_path)
    assert media == ["a"]


def test_save_crops_soon_runs_once_at_a_time(monkeypatch):
    import threading

    calls, gate, started = [], threading.Event(), threading.Event()

    def slow(args, timeout=0):
        calls.append(args)
        started.set()
        gate.wait(5)

    monkeypatch.setattr(worker, "run_engine_sync", slow)
    worker.save_crops_soon("j")
    assert started.wait(5)
    worker.save_crops_soon("j")  # still running: skipped
    gate.set()
    for _ in range(100):
        if "j" not in worker._crops_running:
            break
        threading.Event().wait(0.05)
    assert len(calls) == 1
    started.clear()
    worker.save_crops_soon("j")
    assert started.wait(5) and len(calls) == 2
