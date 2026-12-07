"""Pure guards for TikTok / Shopee post captions."""

from __future__ import annotations

import re

CTA = "Cek keranjang kiri bawah ya!"
LIMITS = {"tiktok": 150, "shopee": 150}
# Shopee Video counts the whole caption (body, CTA line and hashtags); TikTok only the body
WHOLE_CAPTION = frozenset({"shopee"})
PLATFORM_TAG: dict[str, str] = {"tiktok": "#tiktokshop"}  # Shopee has no required tag
_TAG_COUNT = {"tiktok": (4, 5), "shopee": (2, 3)}
_BANNED_TAGS = {
    "#fyp", "#foryou", "#foryoupage", "#fypage", "#viral", "#xyzbca", "#masukberanda",
    "#trending", "#fypp", "#berandatiktok",
}

_LINK_RE = re.compile(
    r"https?://|www\.|shope\.ee|vt\.tiktok|tiktok\.com|shopee\.co\.id"
    r"|\b[a-z0-9-]+\.(?:com|co\.id|id|ee|me|ly|link)(?![a-z0-9])",
    re.IGNORECASE,
)
_CTA_RE = re.compile(
    r"keranjang|\blink\b|\bbio\b|check ?out|\b(?:klik|click)\b", re.IGNORECASE
)
_SENTENCE_RE = re.compile(r".+?(?:[.!?]+(?=\s|$)|$)\s*")
_STOPWORDS = {"yang", "dan", "di", "ke", "ini", "itu", "buat", "sama", "jadi", "banget",
              "sampai", "sampe", "tuh", "nih"}
_SUFFIXES = ("nya", "kan", "lah", "kah", "an")
_MIN_SAID_SHARE = 0.6  # GUESS: tune against real takes


def has_link(text: str) -> bool:
    return bool(_LINK_RE.search(text))


def names_other_platform(text: str, platform: str) -> bool:
    other = "shopee" if platform == "tiktok" else "tiktok"
    return other in text.lower()


def strip_ctas(body: str) -> str:
    lines = []
    for line in body.splitlines():
        kept = "".join(m.group() for m in _SENTENCE_RE.finditer(line)
                       if not _CTA_RE.search(m.group())).strip()
        if kept:
            lines.append(kept)
    return "\n".join(lines)


def _norm_tag(tag: str) -> str:
    core = re.sub(r"[^a-z0-9_]", "", tag.lower())
    return f"#{core}" if core else ""


def _banned(tag: str) -> bool:
    return tag in _BANNED_TAGS or "racun" in tag  # no #racuntiktok / #racunshopee style tags


def clean_hashtags(tags: list[str], platform: str, extra: list[str]) -> list[str]:
    required = PLATFORM_TAG.get(platform, "")
    other = "shopee" if platform == "tiktok" else "tiktok"
    low, high = _TAG_COUNT[platform]

    def usable(raw: list[str]) -> list[str]:
        out: list[str] = []
        for raw_tag in raw:
            t = _norm_tag(raw_tag)
            if t and not _banned(t) and other not in t and t != required and t not in out:
                out.append(t)
        return out

    slots = 1 if required else 0
    chosen = usable(tags)[: high - slots]
    for t in usable(extra):
        if len(chosen) + slots >= low:
            break
        if t not in chosen:
            chosen.append(t)
    return [*chosen, required] if required else chosen


def compose(body: str, hashtags: list[str]) -> str:
    return f"{body}\n{CTA}\n{' '.join(hashtags)}"


def body_limit(platform: str, hashtags: list[str]) -> int:
    """Characters left for the body once the CTA and hashtags are counted, where they count."""
    if platform in WHOLE_CAPTION:
        return LIMITS[platform] - len(compose("", hashtags))
    return LIMITS[platform]


def check(body: str, hashtags: list[str], platform: str) -> str | None:
    if not body.strip():
        return "empty"
    whole = f"{body} {' '.join(hashtags)}"
    if has_link(whole):
        return "link"
    if names_other_platform(whole, platform):
        return "other_platform"
    if len(body) > body_limit(platform, hashtags):
        return "too_long"
    return None


def _words(text: str) -> list[str]:
    out = []
    spaced = re.sub(r"(?<=\d)(?=[a-z])|(?<=[a-z])(?=\d)", " ", text.lower())  # 35ml -> 35 ml
    for w in re.sub(r"[^\w\s]", " ", spaced).split():
        if len(w) > 4:
            for s in _SUFFIXES:
                if w.endswith(s) and len(w) - len(s) >= 3:
                    w = w[: -len(s)]
                    break
        out.append(w)
    return out


def said(phrase: str, spoken: str) -> bool:
    heard = set(_words(spoken))
    words = _words(phrase)
    if any(any(c.isdigit() for c in w) and w not in heard for w in words):
        return False
    content = [w for w in words if len(w) >= 3 and w not in _STOPWORDS]
    if not content:
        return any(c.isdigit() for w in words for c in w)  # numbers/units only: numbers heard
    return sum(w in heard for w in content) / len(content) >= _MIN_SAID_SHARE


_NUMBER_RE = re.compile(r"\d+(?:[.,]\d+)*")
_THOUSANDS_RE = re.compile(r"\d{1,3}(?:[.,]\d{3})+")


def _numbers(text: str) -> set[str]:
    out = set()
    for n in _NUMBER_RE.findall(text):
        out.add(re.sub(r"[.,]", "", n) if _THOUSANDS_RE.fullmatch(n) else n.replace(",", "."))
    return out


def unsaid_numbers(text: str, spoken: str, product: str) -> list[str]:
    """Numbers in text that appear neither in the spoken words nor in the product name.

    Thousands separators are ignored (35.000 == 35000) and digits stick to units either way
    (35ml == 35 ml), because only the digit runs are compared."""
    heard = _numbers(spoken) | _numbers(product)
    return sorted(n for n in _numbers(text) if n not in heard)
