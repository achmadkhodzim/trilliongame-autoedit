"""Which catalog product does a take show: transcript pick + vision pick, Claude on disagreement.

Match study 2026-12-13: the local text model and the local vision agreeing is nearly always
right; when they disagree Claude reading the transcript decides; Claude not sure -> ask the owner.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from . import catalog, gpu, llm, refs
from .job import Job

SCHEMA = {"type": "object", "properties": {
    "product": {"type": "string", "description": "the id (P....) or none"},
    "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
    "evidence": {"type": "string"}}, "required": ["product", "confidence", "evidence"]}
SYSTEM = ("Kamu membaca transkrip video promosi affiliate berbahasa Indonesia. Transkrip dibuat "
          "otomatis (Whisper), jadi nama merek sering salah dengar (mis. 'kaft' = Kahf, "
          "'persaiz' = Precise, 'makeover' = Make Over). Jawab hanya dalam JSON.")
BUNDLE_RULE = ("Kalau pembicara menyebut beberapa produk dan ada produk bundling/paket di daftar, "
               "pilih bundling itu.")


def transcript_text(transcript: dict) -> str:
    return " ".join(s.get("text", "") for s in transcript.get("segments", [])).strip()


def text_pick(transcript: dict, products: list[dict], cfg: dict, unload: bool = False) -> dict:
    """The product the speaker talks about, read by an LLM. Never raises."""
    none = {"product": None, "confidence": None, "evidence": "", "error": None}
    text = transcript_text(transcript)
    if not text:
        return none
    lines = [f"{p['id']}: {p['name']} | {(p.get('title') or '')[:120]}" for p in products]
    user = ("Produk mana dari daftar ini yang dipromosikan di video? Pilih tepat satu id, atau "
            "'none' kalau produknya tidak ada di daftar atau transkrip tidak cukup jelas untuk "
            "membedakan. confidence=high hanya kalau nama/varian produk jelas disebut. "
            + BUNDLE_RULE
            + "\n\nDaftar produk:\n" + "\n".join(lines) + f"\n\nTranskrip:\n{text[:5000]}")
    try:
        r = llm.chat_json(cfg, SYSTEM, user, SCHEMA, unload=unload)
    except Exception as e:  # noqa: BLE001 - the caller moves on to Claude / asking
        return {**none, "error": str(e)[:200]}
    pick = str(r.get("product") or "").strip()
    ids = {p["id"] for p in products}
    return {"product": pick if pick in ids else None,
            "confidence": r.get("confidence"), "evidence": str(r.get("evidence") or "")[:160],
            "error": None}


def _prompt_for(name: str, tpl: dict) -> str:
    try:
        cat = llm.product_category(llm.main(tpl), name)
        return f"{cat['category'].strip().lower().rstrip('.')}."
    except llm.LLMError:
        return "product."


def detector_prompt(products: list[dict], tpl: dict) -> str:
    """Detector prompt covering every candidate's category (cached in the catalog entry)."""
    cats: list[str] = []
    for p in products:
        if not p.get("detect_prompt"):
            p["detect_prompt"] = _prompt_for(p["name"], tpl)
            catalog.save(p)
        if p["detect_prompt"] not in cats:
            cats.append(p["detect_prompt"])
    return " ".join(cats)


def vision_pick(video: Path, products: list[dict], prompt: str, mcfg: dict, dcfg: dict,
                seen: Path | None) -> dict:
    """Product whose references the video's object crops resemble most (p75 of each crop's best
    similarity). A product without references scores -1."""
    from . import media, vision

    gpu.prepare_cuda_dlls()
    dev = gpu.device()
    det = vision.Detector(mcfg["detector"], dev)
    sim = vision.Similarity(mcfg["similarity_model"], dev)
    frames = [f for _, f in media.iter_frames(video, mcfg["fps"], mcfg["width"])]
    crops: list[Any] = []
    best_crop, best_det = None, -1.0
    for i in range(0, len(frames), 8):
        batch = frames[i:i + 8]
        for im, ds in zip(batch, det(batch, prompt, dcfg["box_threshold"],
                                     dcfg["text_threshold"]), strict=True):
            for b, sc, _ in ds[:1]:
                crops.append(vision._crop(im, b))
                if sc > best_det:
                    best_crop, best_det = crops[-1], sc
    if seen is not None and best_crop is not None:
        im = best_crop if isinstance(best_crop, Image.Image) else Image.fromarray(best_crop)
        im.convert("RGB").save(seen, quality=88)
    scores = {p["id"]: -1.0 for p in products}
    if not crops:
        return {"product": None, "scores": scores, "margin": 0.0, "crops": 0, "error": None}
    parts = [sim.image_emb(crops[i:i + 32]) for i in range(0, len(crops), 32)]
    crop_emb = parts[0] if len(parts) == 1 else sim.torch.cat(parts)
    for p in products:
        emb = vision._embed_refs(sim, refs.match_refs(p))
        if emb is not None:
            scores[p["id"]] = float(np.percentile(vision.ref_sims(crop_emb, emb), 75))
    ranked = sorted(scores.values(), reverse=True)
    margin = ranked[0] - (ranked[1] if len(ranked) > 1 else 0.0)
    best = max(scores, key=lambda k: scores[k])
    return {"product": best if scores[best] > -1.0 else None,
            "scores": {k: round(v, 3) for k, v in scores.items()},
            "margin": round(margin, 3), "crops": len(crops), "error": None}


def decide(text: dict, vision: dict, ask_claude: Callable[[], dict] | None,
           candidates: list[str]) -> dict:
    """Agree -> that product; else Claude when it is sure; else nobody (ask the owner)."""
    t, v = text.get("product"), vision.get("product")
    claude: dict | None = None
    product, by = None, "ask"
    if t and t == v:
        product, by = t, "agree"
    elif ask_claude is not None:
        try:
            claude = ask_claude()
        except Exception as e:  # noqa: BLE001
            claude = {"product": None, "error": str(e)[:200]}
        if claude.get("product") in candidates and claude.get("confidence") == "high":
            product, by = claude["product"], "claude"
    guesses: list[str] = []
    for pid in (t, v, (claude or {}).get("product")):
        if pid and pid in candidates and pid not in guesses:
            guesses.append(pid)
    return {"product": product, "decided_by": by, "text": text, "vision": vision,
            "claude": claude, "guesses": guesses}


def match_job(job: Job, products: list[dict], tpl: dict) -> dict:
    """Pick the job's product from its transcript and video; writes match.json."""
    mcfg = tpl["match"]
    transcript = job.read("transcript.json")
    local = {**tpl["llm"], "provider": "ollama", "model": mcfg["text_model"], "think": False}
    text = text_pick(transcript, products, local, unload=True)
    try:
        prompt = tpl["detect"].get("prompt") or detector_prompt(products, tpl)
        with gpu.turn():
            vis = vision_pick(Path(job.read("job.json")["video"]), products, prompt, mcfg,
                              tpl["detect"], job.dir / "product_seen.jpg")
    except Exception as e:  # noqa: BLE001 - Claude / the owner still get a say
        vis = {"product": None, "scores": {}, "margin": 0.0, "crops": 0, "error": str(e)[:200]}
    finally:
        gpu.free()
    ai = tpl.get("ai", {})
    ask = None
    if ai.get("provider") == "claude-cli":
        claude_cfg = {k: v for k, v in ai.items() if k != "fallback"}
        ask = lambda: text_pick(transcript, products, claude_cfg)  # noqa: E731
    res = decide(text, vis, ask, [p["id"] for p in products])
    names = {p["id"]: p["name"] for p in products}
    res["name"] = names.get(res["product"])
    job.write("match.json", res)
    return res
