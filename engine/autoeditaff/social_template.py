"""No-AI fallback captions for TikTok / Shopee posts. Always passes social_rules.check."""

from __future__ import annotations

import re
from typing import Any

from . import social_rules as rules

# GUESS: keyword lists, extend freely
_CATEGORIES: dict[str, tuple[str, ...]] = {
    "parfum": ("parfum", "perfume", "edp", "edt", "eau de"),
    "serum": ("serum",),
    "toner": ("toner",),
    "sunscreen": ("sunscreen", "sunblock", "spf"),
    "pelembab": ("moisturizer", "pelembab"),
    "lipstik": ("lipstick", "lipstik", "lip cream", "lip tint"),
    "cushion": ("cushion",),
    "bedak": ("bedak",),
    "sabun muka": ("facial wash", "cleanser", "sabun muka"),
    "body lotion": ("body lotion",),
    "sampo": ("shampoo", "sampo"),
    "masker": ("masker",),
}
_TARGETS: dict[str, tuple[str, ...]] = {
    "wanita": ("wanita", "women", "cewek"),
    "pria": ("pria", "men", "cowok"),
    "unisex": ("unisex",),
}
_SIZE_RE = re.compile(r"(\d+)\s?(ml|gram|gr|g)\b", re.IGNORECASE)
BENEFITS = ["awet", "tahan lama", "wangi", "lembut", "segar", "nggak lengket", "ringan",
            "cepat meresap", "nggak nyengat", "adem", "lembap", "halus", "glowing"]

# (pattern, fields it needs)
_PATTERNS: dict[str, list[str]] = {
    "tiktok": [
        "{benefit1}, {category} yang lagi aku pakai",
        "Cari {category} {target} yang {benefit1}? Ini salah satunya",
        "{product}: {benefit1} dan {benefit2}",
        "{category} {size} yang {benefit1}, cocok buat dipakai harian",
    ],
    "shopee": [
        "{category} {target} {size} yang {benefit1}. {benefit2} juga",
        "{product}, {category} yang {benefit1} dan {benefit2}",
        "{category} {size} buat kamu yang cari {benefit1}",
        "{category} {target} dengan {benefit1}, enak dipakai harian",
    ],
}
_GENERIC = {
    "tiktok": "Lagi coba {product}, ini kesan pertamaku",
    "shopee": "{product}, dicoba langsung buat dipakai harian",
}
_FALLBACK_TAGS = {
    "tiktok": ["#rekomendasiproduk", "#reviewjujur", "#tiktokshop"],
    "shopee": ["#rekomendasiproduk", "#reviewjujur"],
}


def _has(text: str, kw: str) -> bool:
    return re.search(rf"(?<![a-z0-9]){re.escape(kw)}(?![a-z0-9])", text) is not None


def rule_facts(name: str, title: str) -> dict[str, str]:
    text = f"{name} {title}".lower()
    facts = {"category": "", "size": "", "target": ""}
    for cat, kws in _CATEGORIES.items():
        if any(_has(text, k) for k in kws):
            facts["category"] = cat
            break
    for target, kws in _TARGETS.items():
        if any(_has(text, k) for k in kws):
            facts["target"] = target
            break
    m = _SIZE_RE.search(text)
    if m:
        facts["size"] = f"{m.group(1)}{m.group(2)}"
    return facts


def spoken_benefits(spoken: str) -> list[str]:
    return [b for b in BENEFITS if rules.said(b, spoken)]


def template_hashtags(platform: str, facts: dict[str, str]) -> list[str]:
    cat, target = facts.get("category", ""), facts.get("target", "")
    tags: list[str] = []
    if cat:
        tags.append(f"#{cat}")
        if target and platform == "tiktok":
            tags.append(f"#{cat}{target}")
        tags.append(f"#rekomendasi{cat}")
    # fallbacks pad the list when the category tags are too few
    return rules.clean_hashtags(tags, platform, _FALLBACK_TAGS[platform])


def _render(pattern: str, values: dict[str, str]) -> str | None:
    fields = re.findall(r"{(\w+)}", pattern)
    if any(not values.get(f) for f in fields):
        return None
    text = re.sub(r"\s+", " ", pattern.format(**values)).strip()
    return text[:1].upper() + text[1:]


def template_caption(platform: str, product: str, facts: dict[str, str],
                     benefits: list[str], variety: int) -> dict[str, Any]:
    product = product.strip()
    if rules.has_link(product) or rules.names_other_platform(product, platform):
        product = ""  # a link or the other platform's name must never reach the body
    values = {
        "product": product or "produk ini",
        "category": facts.get("category", ""),
        "size": facts.get("size", ""),
        "target": facts.get("target", ""),
        "benefit1": benefits[0] if benefits else "",
        "benefit2": benefits[1] if len(benefits) > 1 else "",
    }
    patterns = _PATTERNS[platform]
    start = variety % len(patterns)
    order = [patterns[(start + i) % len(patterns)] for i in range(len(patterns))]
    hashtags = template_hashtags(platform, facts)
    limit = rules.body_limit(platform, hashtags)
    body = ""
    # patterns using benefit2 are the longest; when over the limit they are dropped first
    for skip_b2 in (False, True):
        for pat in order:
            if skip_b2 and "{benefit2}" in pat:
                continue
            cand = _render(pat, values)
            if cand and len(cand) <= limit:
                body = cand
                break
        if body:
            break
    if not body:
        generic = _GENERIC[platform]
        body = _render(generic, values) or ""
        if not body or len(body) > limit:
            room = limit - len(generic.format(product=""))
            values["product"] = values["product"][: max(room, 0)].strip() or "produk ini"
            body = _render(generic, values) or "Produk ini, dicoba langsung"
    if rules.check(body, hashtags, platform):  # facts/benefits were unsafe: neutral body
        body = _render(_GENERIC[platform], {"product": "produk ini"}) or ""
        hashtags = rules.clean_hashtags([], platform, _FALLBACK_TAGS[platform])
    return {"body": body, "hashtags": hashtags,
            "text": rules.compose(body, hashtags), "source": "template"}
