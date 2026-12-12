"""Matcher: text pick, vision pick and the decision between them (no models loaded)."""

from pathlib import Path

import numpy as np
import pytest
import torch
from PIL import Image

from autoeditaff import gpu, llm, match, media, refs, vision

PRODS = [{"id": "P1", "name": "Sepatu A", "title": "Sepatu lari A original"},
         {"id": "P2", "name": "Tas B", "title": "Tas B"}]
TR = {"segments": [{"text": "ini sepatu"}, {"text": "bagus banget"}]}


def boom():
    raise AssertionError("Claude must not be called")


def test_decide_agree_skips_claude():
    r = match.decide({"product": "P1"}, {"product": "P1"}, boom, ["P1", "P2"])
    assert (r["product"], r["decided_by"], r["claude"]) == ("P1", "agree", None)


def test_decide_disagree_claude_high():
    r = match.decide({"product": "P1"}, {"product": "P2"},
                     lambda: {"product": "P2", "confidence": "high"}, ["P1", "P2"])
    assert (r["product"], r["decided_by"], r["guesses"]) == ("P2", "claude", ["P1", "P2"])


def test_decide_claude_not_sure_asks():
    r = match.decide({"product": "P1"}, {"product": "P2"},
                     lambda: {"product": "P2", "confidence": "medium"}, ["P1", "P2"])
    assert (r["product"], r["decided_by"], r["guesses"]) == (None, "ask", ["P1", "P2"])


def test_decide_text_error_goes_to_claude():
    r = match.decide({"product": None, "error": "connection refused"}, {"product": "P2"},
                     lambda: {"product": "P2", "confidence": "high"}, ["P1", "P2"])
    assert (r["product"], r["decided_by"]) == ("P2", "claude")


def test_decide_no_claude_asks():
    r = match.decide({"product": "P1"}, {"product": "P2"}, None, ["P1", "P2"])
    assert (r["product"], r["decided_by"], r["claude"]) == (None, "ask", None)


def test_decide_claude_pid_not_candidate():
    r = match.decide({"product": "P1"}, {"product": "P2"},
                     lambda: {"product": "P9", "confidence": "high"}, ["P1", "P2"])
    assert (r["product"], r["decided_by"]) == (None, "ask")
    assert "P9" not in r["guesses"]


def test_decide_claude_exception_asks():
    def bad():
        raise RuntimeError("down")

    r = match.decide({"product": None}, {"product": None}, bad, ["P1"])
    assert r["decided_by"] == "ask" and r["claude"]["error"]


def test_text_pick_empty_transcript(monkeypatch):
    monkeypatch.setattr(llm, "chat_json", lambda *a, **k: boom())
    r = match.text_pick({"segments": [{"text": "  "}]}, PRODS, {})
    assert r["product"] is None and r["error"] is None


def test_text_pick_rejects_unknown_id(monkeypatch):
    monkeypatch.setattr(llm, "chat_json", lambda *a, **k: {
        "product": "P9", "confidence": "high", "evidence": "x"})
    assert match.text_pick(TR, PRODS, {})["product"] is None


def test_text_pick_prompt_has_bundle_rule(monkeypatch):
    seen = {}

    def fake(cfg, system, user, schema, unload=False):
        seen["user"], seen["unload"] = user, unload
        return {"product": "P1", "confidence": "high", "evidence": "sepatu"}

    monkeypatch.setattr(llm, "chat_json", fake)
    r = match.text_pick(TR, PRODS, {"provider": "ollama"}, unload=True)
    assert r["product"] == "P1" and r["confidence"] == "high" and seen["unload"]
    assert "bundling" in seen["user"] and "ini sepatu bagus banget" in seen["user"]
    for p in PRODS:
        assert f"{p['id']}: {p['name']} | {p['title']}" in seen["user"]


def test_text_pick_error(monkeypatch):
    def bad(*a, **k):
        raise llm.LLMError("connection refused")

    monkeypatch.setattr(llm, "chat_json", bad)
    r = match.text_pick(TR, PRODS, {})
    assert r["product"] is None and "refused" in r["error"]


class FakeDet:
    def __init__(self, *a):
        pass

    def __call__(self, images, prompt, box_thr, text_thr):
        return [[([0, 0, 32, 32], 0.9, "x")] for _ in images]


class FakeSim:
    torch = torch

    def __init__(self, *a):
        pass

    def image_emb(self, images):
        out = []
        for im in images:
            v = float(np.asarray(im).mean())
            out.append([1.0, 0.0] if v < 128 else [0.0, 1.0])
        return torch.tensor(out)


def test_vision_scores_product_without_refs(monkeypatch, tmp_path):
    black = tmp_path / "ref.jpg"
    Image.new("RGB", (64, 64), "black").save(black)
    monkeypatch.setattr(refs, "match_refs", lambda p: [black] if p["id"] == "P1" else [])
    monkeypatch.setattr(vision, "Detector", FakeDet)
    monkeypatch.setattr(vision, "Similarity", FakeSim)
    monkeypatch.setattr(media, "iter_frames",
                        lambda v, fps, w: ((i, np.zeros((64, 64, 3), np.uint8)) for i in range(5)))
    monkeypatch.setattr(gpu, "prepare_cuda_dlls", lambda: None)
    monkeypatch.setattr(gpu, "device", lambda: "cpu")
    seen = tmp_path / "seen.jpg"
    r = match.vision_pick(Path("v.mp4"), PRODS, "shoe.",
                          {"detector": "d", "similarity_model": "s", "fps": 0.5, "width": 640},
                          {"box_threshold": 0.3, "text_threshold": 0.25}, seen)
    assert r["scores"]["P2"] == -1.0 and r["product"] == "P1" and r["crops"] == 5
    assert r["scores"]["P1"] == pytest.approx(1.0) and r["error"] is None
    assert seen.exists()


def test_vision_no_crops(monkeypatch):
    monkeypatch.setattr(refs, "match_refs", lambda p: [])
    monkeypatch.setattr(vision, "Detector", lambda *a: (lambda im, *r: [[] for _ in im]))
    monkeypatch.setattr(vision, "Similarity", FakeSim)
    monkeypatch.setattr(media, "iter_frames",
                        lambda v, fps, w: iter([(0, np.zeros((64, 64, 3), np.uint8))]))
    monkeypatch.setattr(gpu, "prepare_cuda_dlls", lambda: None)
    monkeypatch.setattr(gpu, "device", lambda: "cpu")
    r = match.vision_pick(Path("v.mp4"), PRODS, "x.", {"fps": 0.5, "width": 640,
                          "detector": "d", "similarity_model": "s"},
                          {"box_threshold": 0.3, "text_threshold": 0.25}, None)
    assert r["product"] is None and r["crops"] == 0


def test_match_job_prompt_failure_still_decides(monkeypatch, tmp_path):
    from autoeditaff.job import Job

    job = Job("j", tmp_path)
    job.write("transcript.json", TR)
    job.write("job.json", {"video": "v.mp4"})

    def bad(*a):
        raise RuntimeError("bad category")

    monkeypatch.setattr(match, "detector_prompt", bad)
    monkeypatch.setattr(match, "text_pick", lambda *a, **k: {
        "product": "P1", "confidence": "high", "evidence": "", "error": None})
    monkeypatch.setattr(gpu, "free", lambda: None)
    tpl = {"match": {"text_model": "m"}, "llm": {}, "detect": {}, "ai": {"provider": "ollama"}}
    r = match.match_job(job, PRODS, tpl)
    assert r["vision"]["error"] and r["decided_by"] == "ask" and job.has("match.json")


def test_cli_match_without_transcript(monkeypatch, tmp_path, capsys):
    from autoeditaff import cli, pipeline

    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    v = tmp_path / "a.mp4"
    v.write_bytes(b"x")
    job = pipeline.create_job(v, "produk", job_id="nojob")
    assert job.job_id == "nojob"
    with pytest.raises(SystemExit):
        cli.main(["match", "--job", "nojob", "--products", "P1"])
    assert "no transcript yet" in capsys.readouterr().err


def test_vision_pick_embeds_crops_in_chunks_of_32(monkeypatch, tmp_path):
    black = tmp_path / "ref.jpg"
    Image.new("RGB", (64, 64), "black").save(black)
    sizes = []

    class Sim(FakeSim):
        def image_emb(self, images):
            sizes.append(len(images))
            return super().image_emb(images)

    monkeypatch.setattr(refs, "match_refs", lambda p: [black] if p["id"] == "P1" else [])
    monkeypatch.setattr(vision, "Detector", FakeDet)
    monkeypatch.setattr(vision, "Similarity", Sim)
    monkeypatch.setattr(media, "iter_frames",
                        lambda v, fps, w: ((i, np.zeros((64, 64, 3), np.uint8)) for i in range(70)))
    monkeypatch.setattr(gpu, "prepare_cuda_dlls", lambda: None)
    monkeypatch.setattr(gpu, "device", lambda: "cpu")
    monkeypatch.setattr(vision, "_embed_refs", lambda sim, photos: (
        torch.tensor([[1.0, 0.0]]) if photos else None))
    r = match.vision_pick(Path("v.mp4"), PRODS, "x.",
                          {"detector": "d", "similarity_model": "s", "fps": 0.5, "width": 640},
                          {"box_threshold": 0.3, "text_threshold": 0.25}, None)
    assert r["crops"] == 70 and max(sizes) == 32 and sum(sizes) == 70
    assert r["scores"]["P1"] == pytest.approx(1.0)
