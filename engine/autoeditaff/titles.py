"""Short cover titles from long Shopee SEO titles.

The LLM only splits the title into parts (brand, product name, type, key spec); rules
build the title, abbreviate known terms, drop SEO filler, and reject any word that is not
in the source. Formula: brand + product name, or product type + one key spec when there
is no real brand / the name is generic.
"""

from __future__ import annotations

import difflib
import os
import re
import unicodedata
from functools import lru_cache
from pathlib import Path
from typing import Any

from . import llm

# The title must fit the cover frame in at most 2 lines (covers/cover-frame: Arial Black,
# uppercase, text box = frame 897px - 2x8px border - 2x24px padding). The template shrinks
# the font from 98px down to 44px until it fits; titles that fit at a large size are
# preferred so the cover stays bold.
BOX_W = 833
TITLE_MAX_PX = 98
TITLE_MIN_PX = 44
COMFORT_PX = 72
LINE_LIMIT = 2
_FONT_FILE = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts" / "ariblk.ttf"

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


def _plain(text: str) -> str:
    """Curly quotes to straight, accents dropped (L’Oréal -> L'Oreal)."""
    text = (text or "").replace("’", "'").replace("‘", "'").replace("`", "'")
    return "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))


def _tokens(text: str) -> list[str]:
    return [t.upper() for t in _TOKEN.findall(_plain(text))]


# A spec that tells a buyer nothing: a single piece ("isi 1 Pc", "1 pcs").
_USELESS_SPEC = re.compile(r"^\s*(isi\s*)?1\s*(pc|pcs|buah|unit|biji)?\s*$", re.I)


@lru_cache(maxsize=16)
def _font(px: int):  # noqa: ANN202 - PIL font or None
    try:
        from PIL import ImageFont

        return ImageFont.truetype(str(_FONT_FILE), px)
    except (OSError, ImportError):
        return None


def _width(text: str, px: int) -> float:
    f = _font(px)
    return f.getlength(text) if f else len(text) * px * 0.8  # Arial Black caps ~0.8em


def cover_lines(title: str, px: int) -> list[str] | None:
    """The title wrapped like the cover template does at font size `px` (2-3 words: first
    word on its own line); None when a single word is wider than the box."""
    words = _plain(title).upper().split()
    if not words:
        return []
    if 2 <= len(words) <= 3:
        rows = [[words[0]], words[1:]]
        out = []
        for r in rows:  # a forced row may still wrap
            row = " ".join(r)
            wrapped = cover_lines(row, px) if len(r) > 1 and _width(row, px) > BOX_W else [row]
            if wrapped is None:
                return None
            out += wrapped
        return out if all(_width(x, px) <= BOX_W for x in out) else None
    lines: list[str] = []
    cur = ""
    for w in words:
        if _width(w, px) > BOX_W:
            return None
        nxt = f"{cur} {w}".strip()
        if _width(nxt, px) <= BOX_W:
            cur = nxt
        else:
            lines.append(cur)
            cur = w
    lines.append(cur)
    return lines


def fit_px(title: str) -> int | None:
    """Largest font size (template steps of 2px) at which the title fits in 2 lines."""
    for px in range(TITLE_MAX_PX, TITLE_MIN_PX - 1, -2):
        ln = cover_lines(title, px)
        if ln is not None and len(ln) <= LINE_LIMIT:
            return px
    return None


def _fits(words: list[str], min_px: int = TITLE_MIN_PX) -> bool:
    px = fit_px(" ".join(words)) if words else None
    return px is not None and px >= min_px


def _in_source(word: str, source: set[str]) -> str | None:
    """The word as the source spells it: exact, or a near-identical spelling the model
    "corrected" (LIPSTICK -> the title's LIPSTIK). None when it is not in the source."""
    if word in source:
        return word
    if len(word) < 5:
        return None
    close = difflib.get_close_matches(word, [w for w in source if len(w) >= 4], n=1, cutoff=0.85)
    return close[0] if close else None


def _clean(part: str, source: set[str]) -> list[str] | None:
    """Abbreviated, filler-free words of `part`; None when a word is not in the source."""
    words = [_in_source(w, source) for w in _tokens(abbreviate(part or "")) if w not in FILLER]
    if any(w is None for w in words):
        return None
    return [w for w in words if w]


def compose(parts: dict[str, Any], sources: list[str]) -> str | None:
    """Build the title from LLM parts; None when no candidate passes the rules."""
    source = {w for s in sources for w in _tokens(abbreviate(s))}
    brand = _clean(parts.get("brand", ""), source) or []
    ptype = _clean(TYPE_DROP.sub(" ", parts.get("product_type", "")), source) or []
    raw_spec = parts.get("key_spec", "") or ""
    spec = [] if _USELESS_SPEC.match(raw_spec) else (_clean(raw_spec, source) or [])
    short = _clean(TYPE_DROP.sub(" ", parts.get("short_type", "") or ""), source) or []
    if short == ptype:
        short = []
    abbr = abbreviate(parts.get("product_type", "")).strip().upper()
    type_abbr = [abbr] if abbr in TYPE_ABBR and abbr in source else []
    # The name must say which product this is: no brand, type words or type abbreviations
    # ("Extrait de Parfum", "Classic Tumbler" -> "Classic").
    name = _clean(TYPE_DROP.sub(" ", parts.get("product_name", "")), source) or []
    name = [w for w in name if w not in brand and w not in ptype and w not in TYPE_ABBR]

    if not brand:
        # No brand: the "name" is usually a material or feature ("Stainless"); type + spec
        # says more ("TUMBLER 1L", "RAK PIRING 2 SUSUN").
        cands = [ptype + spec, ptype, short + spec, short] if ptype else [name]
    else:
        # A long brand ("L'Oreal Paris") may shrink to its first word to make room.
        brands = [brand, brand[:1]] if len(brand) > 1 else [brand]
        named = [b + name + type_abbr for b in brands] + [b + name for b in brands] if name else []
        if ptype:
            # The title must say what the item is (a lip cream, a serum, a tumbler): the
            # product type comes before the model name. Perfume types are dropped above,
            # so perfumes keep brand + scent name ("HEURA HER").
            # Long types ("Brightening Serum", "Suplemen Tulang dan Gigi") also by their core
            # word; the full brand is tried with both before it is shortened.
            typed = []
            for b in brands:
                typed += [b + name + ptype] if name else []
                typed += [b + ptype + spec, b + ptype]
                if short:
                    typed += [b + name[:1] + short] if name else []
                    typed += [b + short + spec, b + short]
            cands = [*typed, *named]
        else:
            cands = named
        # still too long: the first words of the name ("OCTARINE BLOOMING")
        cands += [b + name[:k] for b in brands for k in (2, 1)] if name else []
    cands = [c for c in cands if c and c not in ([brand], [brand[:1]])]  # brand alone: no
    for min_px in (COMFORT_PX, TITLE_MIN_PX):  # big and bold first, then anything that fits
        for c in cands:
            if _fits(c, min_px):
                return " ".join(c)
    return None


def rule_title(name: str, title: str = "") -> str:
    """No-LLM fallback: the product name (or title) without type words and filler, trimmed."""
    text = TYPE_DROP.sub(" ", abbreviate(name or title))
    words: list[str] = []
    for w in _tokens(text):
        if w in FILLER:
            continue
        if not _fits(words + [w], COMFORT_PX):
            break
        words.append(w)
    return " ".join(words) or (name or title)[:20].upper()


SYSTEM = (
    "You split an Indonesian marketplace (Shopee) product title into parts for a short "
    "video cover title. Titles are stuffed with SEO keywords; ignore them. Copy words exactly "
    "as they appear in the title, never translate or invent. Return JSON with: brand (the "
    "maker's brand, empty if none or unclear), product_name (the model/variant/scent name that "
    "tells this product apart, without the brand and without the product type; empty if the "
    "product only has a generic name), product_type (what the item is, e.g. 'Tumbler', "
    "'Rak Piring', 'Eau de Parfum', 'Serum', 'Lip Cream'; the short everyday words a buyer "
    "uses, 1-3 words, never the brand), short_type (the one core word of product_type, "
    "e.g. 'Serum' for 'Brightening Serum', 'Suplemen' for 'Suplemen Tulang', 'Lipstick' for "
    "'Liquid Lipstick'), key_spec (one spec a buyer cares about most, "
    "e.g. '1 Liter', '2 Susun', '16oz', 'SPF 50'; empty if none).\n"
    "Examples:\n"
    "'Mykonos California Extrait de Parfum 30ml Parfum Pria Wanita' -> brand Mykonos, "
    "product_name California, product_type Extrait de Parfum, key_spec 30ml.\n"
    "'Botol Minum 2 Liter Motivasi Anti Bocor BPA Free Murah' -> brand '', product_name '', "
    "product_type Botol Minum, key_spec 2 Liter.\n"
    "'[BARU] Wardah Colorfit Velvet Matte Lip Mousse Lipstik Tahan Lama' -> brand Wardah, "
    "product_name Colorfit Velvet Matte, product_type Lip Mousse, key_spec ''.\n"
    "A word before ' - ' at the very start is usually the brand ('Rider Vest - Singlet "
    "Pria' -> brand Rider). A made-up name at the start of the title is the brand "
    "('Autumn Glyco Lips Exfoliating Serum' -> brand Autumn). "
    "Packaging (Pouch, Botol, Sachet, Refill, Tube) is never the product_type: "
    "'SUNSILK SHAMPOO SILKY SMOOTH POUCH 900ml' -> product_type Shampoo. "
    "For perfume the product_name is the scent's name, never the concentration "
    "(Extrait de Parfum / Eau de Parfum / EDP are product_type)."
)
SCHEMA = {
    "type": "object",
    "properties": {
        k: {"type": "string"}
        for k in ("brand", "product_name", "product_type", "short_type", "key_spec")
    },
    "required": ["brand", "product_name", "product_type", "short_type", "key_spec"],
}


PITCH_SYSTEM = (
    "You write the title text for the cover of a short Indonesian affiliate video (TikTok / "
    "Shopee Video) that sells one product. Write 6 different title options the way "
    "Indonesian shoppers talk: casual, freely mixing Indonesian and English. Keep a "
    "product word in English when that is what people say ('sunscreen', 'body lotion', "
    "'lip cream', 'exfoliating serum', 'cushion'); never force a translation that sounds "
    "odd or that people rarely use.\n"
    "Rules for every option:\n"
    "- If the product has a brand, the brand name is in it.\n"
    "- It is clear what the product is (its type in everyday words).\n"
    "- 2 to 7 words. It may add one detail a buyer cares about from the listing (for whom, "
    "variant, size, packaging).\n"
    "- Never use the word 'viral'.\n"
    "- Never claim anything the listing does not say: no prices, discounts, 'no.1', "
    "'terbaik', BPOM, halal or original unless the listing says it.\n"
    "- Every detail comes from the listing; never add one it does not have (no 'kemasan "
    "baru' or 'botol' unless it says so). Keep brand and product line names as written, "
    "never translate them ('Serum Burst' stays 'Serum Burst', not 'serum tabur').\n"
    "- No emoji, hashtags or quotes.\n"
    "Vary the style between options. Examples of the style the user likes: "
    "'Rider singlet cowok hitam', 'Imboost suplemen tulang gigi', 'Body gel booster dari "
    "Dabe', 'Shampoo Sunsilk kemasan pouch', 'Serum eksfo bibir dari Autumn'."
)
PITCH_SCHEMA = {
    "type": "object",
    "properties": {"titles": {"type": "array", "items": {"type": "string"}}},
    "required": ["titles"],
}
# Claims a title may only make when the listing makes them.
CLAIMS = {"NO.1", "NO1", "TERBAIK", "TERMURAH", "MURAH", "DISKON", "PROMO", "GRATIS", "BPOM",
          "HALAL", "ORIGINAL", "ORI", "ASLI", "100%", "TERLARIS", "SALE", "COD"}
BANNED = re.compile(r"VIRAL")  # the owner never wants it on a cover, even when the listing says it


def _tidy(text: str) -> str:
    text = re.sub(r"[^\w\s&'+.%-]", " ", _plain(text or ""))
    return re.sub(r"\s+", " ", text).strip(" -.").upper()


def check_pitch(cand: str, brand: str, sources: list[str]) -> tuple[str, int] | None:
    """(title, font px) when a free-written title is usable on the cover, else None:
    the brand (if any) is in it, 2-8 words, not BANNED, no claim the listing does not make, and it
    fits the cover frame in 2 lines."""
    t = _tidy(cand)
    words = t.split()
    if not 2 <= len(words) <= 8 or BANNED.search(t):
        return None
    toks = set(_tokens(t))
    source = {w for s in sources for w in _tokens(abbreviate(s))}
    if any(w in CLAIMS and w not in source for w in toks):
        return None
    btoks = [w for w in _tokens(brand) if w not in FILLER and w in source]
    if btoks and not _in_source(btoks[0], toks):
        return None
    px = fit_px(t)
    return (t, px) if px is not None else None


def pitch(parts: dict[str, Any], name: str, title: str, llm_cfg: dict[str, Any],
          tries: int = 2) -> list[str]:
    """Catchy title options written by the LLM from what the product is; only the ones
    that pass check_pitch, big-font ones first (in the LLM's order)."""
    sources = [s for s in (title, name) if s]
    user = (f"Listing title: {title or name}\nShort name: {name}\n"
            f"What the product is: brand {parts.get('brand') or '(none)'}; "
            f"product {parts.get('product_name') or '-'}; "
            f"type {parts.get('product_type') or '-'}; spec {parts.get('key_spec') or '-'}")
    for _ in range(tries):
        try:
            res = llm.chat_json(llm_cfg, PITCH_SYSTEM, user, PITCH_SCHEMA, unload=True)
        except llm.LLMError:
            return []
        raw = res.get("titles", []) if isinstance(res, dict) else []
        ok: list[tuple[str, int]] = []
        for c in raw:
            r = check_pitch(str(c), parts.get("brand") or "", sources)
            if r and r[0] not in [o[0] for o in ok]:
                ok.append(r)
        if ok:
            big = [t for t, px in ok if px >= COMFORT_PX]
            return big + [t for t, px in ok if px < COMFORT_PX]
        user += ("\nThe last options broke the rules (brand missing, a claim the listing "
                 "does not make, the word 'viral', or too long). Try again.")
    return []


def suggest(name: str, title: str, llm_cfg: dict[str, Any], tries: int = 2) -> dict[str, Any]:
    """{title, source: 'llm'|'rules', parts, options}; never raises on LLM trouble.

    First the LLM works out what the product is (brand, name, type, spec); then it writes
    catchy title options from that (`pitch`). When no option passes the checks, a title is
    built from the parts by rules (`compose`), and without an LLM from the name."""
    sources = [s for s in (title, name) if s]
    user = f"Product title: {title or name}\nShort name given by the seller/user: {name}"
    parts = None
    built = None
    for _ in range(tries):
        try:
            parts = llm.chat_json(llm_cfg, SYSTEM, user, SCHEMA)
        except llm.LLMError:
            break
        if isinstance(parts, dict):
            built = compose(parts, sources)
            if built:
                break
    if isinstance(parts, dict):
        options = pitch(parts, name, title, llm_cfg)
        if built and built not in options:
            options.append(built)
        if options:
            return {"title": options[0], "source": "llm", "parts": parts, "options": options[:5]}
    t = rule_title(name, title)
    return {"title": t, "source": "rules", "parts": parts if isinstance(parts, dict) else None,
            "options": [t]}
