from pathlib import Path

import pytest

from autoeditaff import catalog, llm, pipeline, refs, vision
from autoeditaff.job import open_job


def test_ref_sims_takes_best_reference():
    torch = pytest.importorskip("torch")
    crops = torch.tensor([[1.0, 0.0], [0.0, 1.0]])
    rfs = torch.tensor([[1.0, 0.0], [0.6, 0.8]])
    assert vision.ref_sims(crops, rfs) == pytest.approx([1.0, 0.8])


def _job(tmp_path, monkeypatch, **meta):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    job = open_job("j1")
    job.write("job.json", {"job_id": "j1", "video": "x.mp4", "product": "Sepatu",
                           "product_id": "P1", "template": None, **meta})
    seen: dict = {}

    def fake(video, product, prompt, ref_photos, cfg):
        seen["refs"] = ref_photos
        return {"n_frames": 0, "visible_ratio": 0.0, "mean_vis": 0.0, "top": [],
                "ref_photos": [str(p) for p in ref_photos]}

    monkeypatch.setattr(vision, "analyze_products", fake)
    monkeypatch.setattr(llm, "product_category",
                        lambda *a, **k: {"category": "shoe", "prompts": []})
    monkeypatch.setattr(pipeline.gpu, "free", lambda: None)
    return job, seen


def test_step_detect_passes_cover_refs(tmp_path, monkeypatch):
    job, seen = _job(tmp_path, monkeypatch)
    entry = {"id": "P1", "name": "Sepatu"}
    monkeypatch.setattr(catalog, "find", lambda pid, name: entry)
    monkeypatch.setattr(refs, "ensure_refs", lambda p: None)
    monkeypatch.setattr(refs, "cover_refs", lambda p: [Path("a.jpg"), Path("b.jpg")])
    pipeline.step_detect(job)
    assert seen["refs"] == [Path("a.jpg"), Path("b.jpg")]


def test_step_detect_survives_ensure_refs_error(tmp_path, monkeypatch):
    job, seen = _job(tmp_path, monkeypatch)
    monkeypatch.setattr(catalog, "find", lambda pid, name: {"id": "P1"})

    def boom(p):
        raise RuntimeError("offline")

    monkeypatch.setattr(refs, "ensure_refs", boom)
    monkeypatch.setattr(refs, "cover_refs", lambda p: [Path("a.jpg")])
    pipeline.step_detect(job)
    assert seen["refs"] == [Path("a.jpg")]


@pytest.mark.parametrize("photo,expected", [("r.jpg", [Path("r.jpg")]), (None, [])])
def test_step_detect_not_in_catalog_uses_job_photo(tmp_path, monkeypatch, photo, expected):
    job, seen = _job(tmp_path, monkeypatch, ref_photo=photo)
    monkeypatch.setattr(catalog, "find", lambda pid, name: None)
    pipeline.step_detect(job)
    assert seen["refs"] == expected


def test_embed_refs_skips_bad_and_missing_photos(tmp_path):
    from PIL import Image
    good = tmp_path / "good.jpg"
    Image.new("RGB", (40, 40), "red").save(good)
    trunc = tmp_path / "trunc.jpg"
    trunc.write_bytes(good.read_bytes()[:30])
    seen = []

    class Sim:
        torch = None

        def image_emb(self, imgs):
            seen.append(len(imgs))
            return "emb"

    assert vision._embed_refs(Sim(), [good, trunc, tmp_path / "gone.jpg"]) == "emb"
    assert seen == [1]
    assert vision._embed_refs(Sim(), [trunc, tmp_path / "gone.jpg"]) is None
