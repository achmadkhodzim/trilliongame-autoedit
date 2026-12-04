"""Pick the short Indonesian tagline shown on the cover thumbnail.

Preferred: a 3-7-word line the speaker actually said (guarded by is_spoken). Fallback: a
generated line from the product name only (never mentions price/promo), flagged for review.
"""

from __future__ import annotations

import re
from typing import Any

from .llm import LLMError, chat_json

_OFFER = re.compile(
    r"\brp ?\d|"
    r"\b(?:rp|ribu|rb|diskon|promo|gratis|harga|murah|voucher|cashback|flash ?sale|potongan)\b"
    r"|\d+ ?%", re.IGNORECASE)
_PUNCT = re.compile(r"[^\w\s]")


def _words(text: str) -> list[str]:
    return _PUNCT.sub(" ", text.lower()).split()


def spoken_text(transcript: dict[str, Any], edl: dict[str, Any]) -> str:
    """Words whose midpoint falls in a main EDL segment's source range, in source order."""
    ranges = [tuple(s["src"]) for s in edl.get("segments", []) if s.get("role") == "main"]
    out = []
    for seg in transcript.get("segments", []):
        for w in seg.get("words", []):
            mid = (w["s"] + w["e"]) / 2
            if any(a <= mid <= b for a, b in ranges):
                out.append(w["w"])
    return " ".join(out)


def is_spoken(tagline: str, spoken: str, min_share: float = 0.8) -> bool:
    content = [w for w in _words(tagline) if len(w) >= 3]
    if not content:
        return False
    have = set(_words(spoken))
    return sum(w in have for w in content) / len(content) >= min_share


def mentions_offer(text: str) -> bool:
    return bool(_OFFER.search(text))


def _n_words(text: str) -> int:
    return len(text.split())


_SYSTEM = ("Kamu editor video TikTok/Shopee affiliate berbahasa Indonesia. "
           "Jawab hanya dalam JSON.")


def _ask_transcript(spoken: str, product: str, llm_cfg: dict[str, Any]) -> dict[str, Any]:
    schema = {"type": "object",
              "properties": {"text": {"type": "string"}, "start": {"type": "number"},
                             "end": {"type": "number"}},
              "required": ["text", "start", "end"]}
    user = (f"Produk: {product}\n"
            "Berikut ucapan pembicara di video review satu take. Pilih SATU tagline pendek "
            "(3-7 kata) untuk sampul video, diambil dari kata-kata pembicara sendiri, dengan "
            "susunan kata sedekat mungkin dengan ucapannya. Soroti hal yang ditonjolkan video "
            "(promo, fitur, manfaat, atau cara pakai). Beri juga detik mulai (start) dan "
            "selesai (end) kalimat itu diucapkan.\n\n" + spoken)
    return chat_json(llm_cfg, _SYSTEM, user, schema, unload=True)


def _ask_generated(product: str, llm_cfg: dict[str, Any]) -> dict[str, Any]:
    schema = {"type": "object", "properties": {"text": {"type": "string"}},
              "required": ["text"]}
    user = (f"Produk: {product}\n"
            "Buat SATU tagline pendek (3-7 kata) berbahasa Indonesia untuk sampul video "
            "affiliate produk ini, menonjolkan manfaat atau fitur. Jangan menyebut harga, "
            "diskon, atau promo.")
    return chat_json(llm_cfg, _SYSTEM, user, schema, unload=True)


def _result(text: str | None, source: str, start: float | None = None,
            end: float | None = None, needs_review: bool = True) -> dict[str, Any]:
    return {"text": text, "source": source, "start": start, "end": end,
            "needs_review": needs_review}


def pick_tagline(transcript: dict[str, Any], edl: dict[str, Any], product: str,
                 cfg: dict[str, Any], llm_cfg: dict[str, Any]) -> dict[str, Any]:
    provider = cfg.get("provider", "ollama")
    if provider != "ollama":
        raise ValueError(f"cover provider {provider} not implemented")
    spoken = spoken_text(transcript, edl)
    try:
        if spoken:
            data = _ask_transcript(spoken, product, llm_cfg)
            text = str(data.get("text", "")).strip()
            if 3 <= _n_words(text) <= 7 and is_spoken(text, spoken):
                return _result(text, "transcript", data.get("start"), data.get("end"),
                               needs_review=False)
        text = str(_ask_generated(product, llm_cfg).get("text", "")).strip()
    except LLMError:
        return _result(None, "none")
    if 3 <= _n_words(text) <= 7 and not mentions_offer(text):
        return _result(text, "generated")
    return _result(None, "none")
