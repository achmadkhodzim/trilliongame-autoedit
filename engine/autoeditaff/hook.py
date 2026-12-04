"""Pick an optional 2-4 s hook: a copy of a strong moment, prepended to the start.

The original moment stays in place (scenes are never reordered); the hook is a preview.
Score = weight_text * LLM hook strength + weight_product * product visibility.
"""

from __future__ import annotations

import re
from typing import Any

from .llm import LLMError, chat_json
from .trim import all_words, snap_to_audio
from .vision import visibility_at

_END = re.compile(r"[.!?,]$")
_SENT = re.compile(r"[.!?]$")
# A hook that opens on a conjunction sounds like it starts mid-thought (GUESS list).
_WEAK_START = {"tapi", "dan", "terus", "trus", "jadi", "karena", "karna", "yang", "sama",
               "atau", "kalau", "kalo", "soalnya", "makanya", "nah", "deh", "dari", "di", "ke",
               "sih", "kan", "gitu"}


def _norm(w: str) -> str:
    return re.sub(r"[^\w]", "", w.lower())


def candidates(transcript: dict[str, Any], cfg: dict[str, Any], strict: bool = True,
               levels: list[float] | None = None,
               silence_db: float = -35.0) -> list[dict[str, Any]]:
    """2-4 s windows of whole words. strict: start at a phrase start and end at a phrase end;
    loose (fallback when strict finds nothing): any word boundaries. levels (dB per 50 ms):
    word edges follow the audio, so a dragged-out last word is not cut off."""
    words = all_words(transcript)
    if levels:
        words = snap_to_audio(words, levels, 0.05, silence_db)
    words = [w for w in words if w["s"] >= cfg["skip_start"]]
    out = []
    for i in range(len(words)):
        phrase_start = i == 0 or bool(_END.search(words[i - 1]["w"])) or (
            words[i]["s"] - words[i - 1]["e"] > 0.3)
        if strict and not phrase_start:
            continue
        if _norm(words[i]["w"]) in _WEAK_START:
            continue
        for j in range(i, len(words)):
            if j > i and words[j]["s"] - words[j - 1]["e"] > 0.6:
                break  # don't bridge a long pause
            if j > i and _SENT.search(words[j - 1]["w"]):
                break  # don't run across a sentence end
            dur = words[j]["e"] - words[i]["s"]
            if dur > cfg["max_len"]:
                break
            ends_well = bool(_END.search(words[j]["w"])) or j == len(words) - 1 or (
                words[j + 1]["s"] - words[j]["e"] > 0.3)
            if dur >= cfg["min_len"] and (ends_well or not strict):
                out.append({"start": round(max(0.0, words[i]["s"] - 0.05), 3),
                            "end": round(words[j]["e"] + 0.1, 3),
                            "text": " ".join(w["w"] for w in words[i:j + 1])})
    if strict and not out:
        return candidates(transcript, cfg, strict=False, levels=levels, silence_db=silence_db)
    return out


def _llm_scores(cands: list[dict[str, Any]], product: str,
                llm_cfg: dict[str, Any]) -> list[dict[str, Any]]:
    schema = {
        "type": "object",
        "properties": {"scores": {"type": "array", "items": {
            "type": "object",
            "properties": {"id": {"type": "integer"}, "score": {"type": "number"},
                           "reason": {"type": "string"}},
            "required": ["id", "score", "reason"]}}},
        "required": ["scores"],
    }
    system = ("Kamu editor video TikTok/Shopee affiliate berbahasa Indonesia. "
              "Jawab hanya dalam JSON.")
    lines = "\n".join(f"{i}. {c['text']}" for i, c in enumerate(cands))
    user = (f"Produk: {product}\n"
            "Berikut potongan kalimat (2-4 detik) dari video review satu take. Nilai tiap "
            "potongan 0-10 sebagai HOOK pembuka video: langsung menarik perhatian, menyebut "
            "manfaat / masalah / hasil / harga / promo, dan bisa dipahami tanpa konteks. "
            "Kalimat yang menggantung atau hanya salam pembuka nilainya rendah. "
            "Alasan singkat (maks 8 kata).\n\n" + lines)
    data = chat_json(llm_cfg, system, user, schema)
    return data.get("scores", [])


def _heuristic(text: str) -> float:
    t = text.lower()
    kw = ["murah", "diskon", "promo", "gratis", "wajib", "rekomendasi", "bagus", "ampuh",
          "hasil", "cuma", "rp", "ribu", "langsung", "beda", "jujur", "akhirnya"]
    return min(10.0, 3 + 2 * sum(k in t for k in kw))


def pick_hook(transcript: dict[str, Any], products: dict[str, Any] | None, product: str,
              cfg: dict[str, Any], llm_cfg: dict[str, Any],
              exclude: list[tuple[float, float]] | None = None,
              levels: list[float] | None = None, silence_db: float = -35.0) -> dict[str, Any]:
    result: dict[str, Any] = {"enabled": cfg["enabled"], "chosen": None, "candidates": [],
                              "llm": llm_cfg["model"], "note": None}
    if not cfg["enabled"]:
        return result
    # never use a retake/blooper as the hook
    def usable(strict: bool) -> list[dict[str, Any]]:
        return [c for c in candidates(transcript, cfg, strict, levels, silence_db)
                if not any(s < c["end"] and e > c["start"] for s, e in (exclude or []))]

    # strict phrases can all sit inside retakes: then any word boundaries will do
    cands = usable(True) or usable(False)
    if not cands:
        result["note"] = "no 2-4 s phrase candidates"
        return result
    for c in cands:
        c["vis"] = round(visibility_at(products, c["start"], c["end"]), 3) if products else 0.0
    # Keep a manageable, non-redundant set for the LLM: best visibility first, then spread.
    cands.sort(key=lambda c: -c["vis"])
    picked: list[dict[str, Any]] = []
    for c in cands:
        if all(c["end"] <= p["start"] or c["start"] >= p["end"] for p in picked):
            picked.append(c)
        if len(picked) >= cfg["max_candidates"]:
            break
    picked.sort(key=lambda c: c["start"])
    try:
        scores = {s["id"]: s for s in _llm_scores(picked, product, llm_cfg)}
    except LLMError as e:
        result["note"] = f"LLM unavailable, keyword heuristic used: {e}"[:200]
        scores = {}
    vmax = max([c["vis"] for c in picked] + [0.3])
    for i, c in enumerate(picked):
        s = scores.get(i)
        c["text_score"] = float(s["score"]) if s else _heuristic(c["text"])
        c["reason"] = s["reason"] if s else "heuristic"
        c["score"] = round(cfg["weight_text"] * c["text_score"] / 10
                           + cfg["weight_product"] * c["vis"] / vmax, 3)
    picked.sort(key=lambda c: -c["score"])
    result["candidates"] = picked[:8]
    best = picked[0]
    good_text = best["text_score"] >= cfg.get("min_text_score", 6)
    if good_text and best["score"] >= cfg.get("min_score", 0.45):
        result["chosen"] = best
    else:
        result["note"] = (result["note"] or "") + " no candidate strong enough; no hook"
    return result
