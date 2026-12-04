"""Short cover titles from long Shopee SEO titles.

The LLM only splits the title into parts (brand, product name, type, key spec); rules
build the title, abbreviate known terms, drop SEO filler, and reject any word that is not
in the source. Formula: brand + product name, or product type + one key spec when there
is no real brand / the name is generic.
"""

from __future__ import annotations

import re
from typing import Any

from . import llm

MAX_WORDS = 4
MAX_CHARS = 22

# (pattern, replacement): only abbreviations buyers actually recognise.
ABBREV: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\beau\s+de\s+parfum\b", re.I), "EDP"),
    (re.compile(r"\beau\s+de\s+toilette\b", re.I), "EDT"),
    (re.compile(r"\beau\s+de\s+cologne\b", re.I), "EDC"),
    (re.compile(r"\b(\d+(?:[.,]\d+)?)\s*(?:liter|litre|ltr)\b", re.I), r"\1L"),
    (re.compile(r"\b(\d+)\s*ml\b", re.I), r"\1ML"),
    (re.compile(r"\b(\d+)\s*(?:gram|gr)\b", re.I), r"\1G"),
    (re.compile(r"\bspf\s*(\d+)\b", re.I), r"SPF\1"),
]
TYPE_ABBR = {"EDP", "EDT", "EDC"}

# Category words that never belong in the title (no well-known short form).
TYPE_DROP = re.compile(r"\b(extrait\s+de\s+parfum|extrait|parfum|perfume|minyak\s+wangi)\b", re.I)

# Shopee SEO noise. Grows as new categories show up.
FILLER = {
    "MURAH",
    "TERMURAH",
    "VIRAL",
    "KEKINIAN",
    "ORIGINAL",
    "ORI",
    "COD",
    "FREE",
    "PROMO",
    "DISKON",
    "SALE",
    "BEST",
    "SELLER",
    "BESTSELLER",
    "TERLARIS",
    "LARIS",
    "SERBAGUNA",
    "PREMIUM",
    "MURMER",
    "READY",
    "STOCK",
    "STOK",
    "NEW",
    "BARU",
    "EXCLUSIVE",
    "LAUNCH",
    "IMPORT",
    "BPOM",
    "HALAL",
    "GRATIS",
    "ONGKIR",
    "TERBARU",
    "TRENDY",
    "AESTHETIC",
    "UNISEX",
    "PRIA",
    "WANITA",
    "COWOK",
    "CEWEK",
    "TAHAN",
    "LAMA",
    "LUCU",
    "BAGUS",
}

_TOKEN = re.compile(r"[A-Z0-9][A-Z0-9&'+.]*", re.I)


def abbreviate(text: str) -> str:
    for pat, rep in ABBREV:
        text = pat.sub(rep, text)
    return text


def _tokens(text: str) -> list[str]:
    return [t.upper() for t in _TOKEN.findall(text or "")]


def _fits(words: list[str]) -> bool:
    return 0 < len(words) <= MAX_WORDS and len(" ".join(words)) <= MAX_CHARS


def _clean(part: str, source: set[str]) -> list[str] | None:
    """Abbreviated, filler-free words of `part`; None when a word is not in the source."""
    words = [w for w in _tokens(abbreviate(part or "")) if w not in FILLER]
    if any(w not in source for w in words):
        return None
    return words


def compose(parts: dict[str, Any], sources: list[str]) -> str | None:
    """Build the title from LLM parts; None when no candidate passes the rules."""
    source = {w for s in sources for w in _tokens(abbreviate(s))}
    brand = _clean(parts.get("brand", ""), source) or []
    ptype = _clean(TYPE_DROP.sub(" ", parts.get("product_type", "")), source) or []
    spec = _clean(parts.get("key_spec", ""), source) or []
    abbr = abbreviate(parts.get("product_type", "")).strip().upper()
    type_abbr = [abbr] if abbr in TYPE_ABBR and abbr in source else []
    # The name must say which product this is: no brand, type words or type abbreviations
    # ("Extrait de Parfum", "Classic Tumbler" -> "Classic").
    name = _clean(TYPE_DROP.sub(" ", parts.get("product_name", "")), source) or []
    name = [w for w in name if w not in brand and w not in ptype and w not in TYPE_ABBR]

    if not brand:
        # No brand: the "name" is usually a material or feature ("Stainless"); type + spec
        # says more ("TUMBLER 1L", "RAK PIRING 2 SUSUN").
        cands = [ptype + spec, ptype] if ptype else [name]
    else:
        named = [brand + name + type_abbr, brand + name] if name else []
        cands = [*named, brand + ptype + spec, brand + ptype]
    for c in cands:
        if c == brand:  # the brand alone says nothing about the product
            continue
        if _fits(c):
            return " ".join(c)
    return None


def rule_title(name: str, title: str = "") -> str:
    """No-LLM fallback: the product name (or title) without type words and filler, trimmed."""
    text = TYPE_DROP.sub(" ", abbreviate(name or title))
    words: list[str] = []
    for w in _tokens(text):
        if w in FILLER:
            continue
        if not _fits(words + [w]):
            break
        words.append(w)
    return " ".join(words) or (name or title)[:MAX_CHARS].upper()


SYSTEM = (
    "You split an Indonesian marketplace (Shopee) product title into parts for a short "
    "video cover title. Titles are stuffed with SEO keywords; ignore them. Copy words exactly "
    "as they appear in the title, never translate or invent. Return JSON with: brand (the "
    "maker's brand, empty if none or unclear), product_name (the model/variant/scent name that "
    "tells this product apart, without the brand and without the product type; empty if the "
    "product only has a generic name), product_type (what the item is, e.g. 'Tumbler', "
    "'Rak Piring', 'Eau de Parfum', 'Serum'), key_spec (one spec a buyer cares about most, "
    "e.g. '1 Liter', '2 Susun', '16oz', 'SPF 50'; empty if none).\n"
    "Examples:\n"
    "'Mykonos California Extrait de Parfum 30ml Parfum Pria Wanita' -> brand Mykonos, "
    "product_name California, product_type Extrait de Parfum, key_spec 30ml.\n"
    "'Botol Minum 2 Liter Motivasi Anti Bocor BPA Free Murah' -> brand '', product_name '', "
    "product_type Botol Minum, key_spec 2 Liter.\n"
    "For perfume the product_name is the scent's name, never the concentration "
    "(Extrait de Parfum / Eau de Parfum / EDP are product_type)."
)
SCHEMA = {
    "type": "object",
    "properties": {
        k: {"type": "string"} for k in ("brand", "product_name", "product_type", "key_spec")
    },
    "required": ["brand", "product_name", "product_type", "key_spec"],
}


def suggest(name: str, title: str, llm_cfg: dict[str, Any], tries: int = 2) -> dict[str, Any]:
    """{title, source: 'llm'|'rules', parts}; never raises on LLM trouble."""
    sources = [s for s in (title, name) if s]
    user = f"Product title: {title or name}\nShort name given by the seller/user: {name}"
    parts = None
    for _ in range(tries):
        try:
            parts = llm.chat_json(llm_cfg, SYSTEM, user, SCHEMA, unload=True)
        except llm.LLMError:
            break
        if isinstance(parts, dict):
            t = compose(parts, sources)
            if t:
                return {"title": t, "source": "llm", "parts": parts}
    return {
        "title": rule_title(name, title),
        "source": "rules",
        "parts": parts if isinstance(parts, dict) else None,
    }
