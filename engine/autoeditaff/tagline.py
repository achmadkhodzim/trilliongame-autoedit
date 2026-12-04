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


_OFFER_TOKENS = {"rp", "rb", "ribu", "diskon", "promo", "gratis", "cashback", "voucher"}


def is_spoken(tagline: str, spoken: str, min_share: float = 0.8) -> bool:
    content = [w for w in _words(tagline) if len(w) >= 3]
    if not content:
        return False
    have = set(_words(spoken))
    for w in _words(tagline):
        if (any(c.isdigit() for c in w) or w in _OFFER_TOKENS) and w not in have:
            return False
    if "%" in tagline and "%" not in spoken and "persen" not in have:
        return False
    return sum(w in have for w in content) / len(content) >= min_share


def mentions_offer(text: str) -> bool:
    return bool(_OFFER.search(text))


_CTA = re.compile(r"\b(?:keranjang|checkout|klik|amankan|beli sekarang|link)\b", re.IGNORECASE)


def is_cta(text: str) -> bool:
    return bool(_CTA.search(text))


def _n_words(text: str) -> int:
    return len(text.split())


_SYSTEM = ("Kamu editor video TikTok/Shopee affiliate berbahasa Indonesia. "
           "Jawab hanya dalam JSON.")


def _ask_transcript(spoken: str, product: str, llm_cfg: dict[str, Any],
                    feedback: str | None = None) -> dict[str, Any]:
    schema = {"type": "object",
              "properties": {"text": {"type": "string"}, "start": {"type": "number"},
                             "end": {"type": "number"}},
              "required": ["text", "start", "end"]}
    user = (f"Produk: {product}\n"
            "Berikut ucapan pembicara di video review satu take. Tugasmu: pilih hal UTAMA yang "
            "ditonjolkan video (promo, fitur produk seperti ketahanan atau wangi, manfaat, atau "
            "cara pakai), lalu ringkas jadi SATU tagline sampul sepanjang 3-7 kata, memakai "
            "kata-kata pembicara sendiri; JANGAN menyalin kalimat panjang, ringkas dan buang kata "
            "pengisi. Tagline BUKAN ajakan beli: jangan memuat kata "
            "keranjang, checkout, klik, link, beli sekarang, atau amankan. Contoh: ucapan "
            "\"promonya jangan sampai kehabisan\" -> tagline \"jangan kehabisan promonya\". "
            "Beri juga detik mulai (start) dan selesai (end) bagian itu diucapkan.\n\n" + spoken)
    if feedback:
        user += f"\n\nKoreksi: {feedback}"
    return chat_json(llm_cfg, _SYSTEM, user, schema, unload=True)


def _transcript_problem(text: str, spoken: str) -> str | None:
    n = _n_words(text)
    if not 3 <= n <= 7:
        return f"jawabanmu {n} kata; harus 3-7 kata"
    if is_cta(text):
        return "jawabanmu ajakan beli; pilih promo/fitur/manfaat, bukan ajakan beli"
    if not is_spoken(text, spoken):
        return "jawabanmu memuat kata yang tidak diucapkan; pakai kata pembicara"
    return None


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
        feedback = None
        for _ in range(3 if spoken else 0):
            data = _ask_transcript(spoken, product, llm_cfg, feedback)
            text = str(data.get("text", "")).strip()
            feedback = _transcript_problem(text, spoken)
            if feedback is None:
                return _result(text, "transcript", data.get("start"), data.get("end"),
                               needs_review=False)
        text = str(_ask_generated(product, llm_cfg).get("text", "")).strip()
    except LLMError:
        return _result(None, "none")
    if 3 <= _n_words(text) <= 7 and not mentions_offer(text):
        return _result(text, "generated")
    return _result(None, "none")
