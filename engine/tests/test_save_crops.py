"""Confirmed takes become reference crops."""

import numpy as np

from autoeditaff import pipeline, refs, vision
from autoeditaff.job import open_job


def fr(t, vis, sim):
    return {"t": t, "vis": vis, "box": [0.1, 0.1, 0.5, 0.5], "sim": sim}


def test_pick_crop_frames():
    products = {"frames": [fr(0, .9, .8), fr(1, .8, .8), fr(3, .7, .5), fr(6, .6, .8),
                           fr(9, .1, .8), {"t": 12, "vis": 0.0}]}
    got = pipeline.pick_crop_frames(products, 0.6, 0.2)
    assert [f["t"] for f in got] == [0, 6]
    assert [f["t"] for f in pipeline.pick_crop_frames(products, 0.6, 0.2, n=1)] == [0]


def make_job(tmp_path, monkeypatch, searched="Sepatu", pid="P1"):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    job = open_job("j1")
    job.write("job.json", {"product": "Sepatu", "product_id": pid, "video": "v.mp4"})
    job.write("products.json", {"product": searched, "frames": [fr(0, .9, .8)]})
    return job


def test_save_crops_skips_stale_detection(tmp_path, monkeypatch):
    job = make_job(tmp_path, monkeypatch, searched="Tas")
    called = []
    monkeypatch.setattr(refs, "save_job_crops", lambda *a: called.append(a))
    assert pipeline.save_crops(job)["saved"] == 0
    assert [a[:3] for a in called] == [("P1", "j1", [])]  # sweeps the job's old crops


def test_save_crops_saves_boxes(tmp_path, monkeypatch):
    job = make_job(tmp_path, monkeypatch)
    seen = []
    monkeypatch.setattr(vision, "FrameGrabber",
                        lambda video, width: (lambda t: np.zeros((100, 200, 3), np.uint8)))
    monkeypatch.setattr(
        refs, "save_job_crops",
        lambda pid, jid, crops: seen.append((pid, jid, [c.size for c in crops])) or crops)
    out = pipeline.save_crops(job)
    assert out == {"saved": 1, "product_id": "P1"}
    assert seen[0][:2] == ("P1", "j1")
    # 200x100 frame, box .1-.5 -> pixels 20,10..100,50; 10 % margin -> 12,6..108,54
    assert seen[0][2] == [(96, 48)]


def test_save_crops_without_qualifying_frames_sweeps_old_crops(tmp_path, monkeypatch):
    from PIL import Image
    job = make_job(tmp_path, monkeypatch, pid="P2")
    job.write("products.json", {"product": "Sepatu", "frames": [fr(0, .1, .2)]})
    refs.save_job_crops("P1", "j1", [Image.new("RGB", (50, 50))])
    assert list(refs.crops_dir("P1").glob("j1_*.jpg"))
    assert pipeline.save_crops(job) == {"saved": 0, "product_id": "P2"}
    assert not list(refs.crops_dir("P1").glob("j1_*.jpg"))
