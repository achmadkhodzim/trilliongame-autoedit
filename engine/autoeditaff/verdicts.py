"""The reviewer's verdicts on AI cuts (verdicts.json): right or wrong, both kept as data.

An item: ``{src: [s, e], text, kind, by, origin, verdict, user, at}``. ``origin`` is ``cut``
(something the AI cut) or ``unsure`` (a clause the AI wanted to cut but the rules held back).
For ``unsure``, ``right`` means "the AI was right, cut it". The render never reads this file."""
from __future__ import annotations

import math
from typing import Any

ORIGINS = ("cut", "unsure")
VERDICTS = ("right", "wrong")


def overlap_share(a, b) -> float:
    """Overlap of two ranges as a share of the shorter one."""
    ov = max(0.0, min(a[1], b[1]) - max(a[0], b[0]))
    short = min(a[1] - a[0], b[1] - b[0])
    return ov / short if short > 0 else 0.0


def match(items: list[dict[str, Any]] | None, s: float, e: float,
          origin: str) -> dict[str, Any] | None:
    """The newest verdict of this origin that overlaps [s, e] by half or more."""
    hit = None
    for it in items or []:
        if it.get("origin") == origin and overlap_share(it["src"], (s, e)) >= 0.5:
            hit = it
    return hit


def _clean(it: dict[str, Any]) -> dict[str, Any]:
    src = it.get("src")
    if (not isinstance(src, (list, tuple)) or len(src) != 2
            or not all(isinstance(x, (int, float)) and math.isfinite(x) for x in src)
            or not 0 <= src[0] < src[1]):
        raise ValueError(f"bad src: {src!r}")
    if it.get("origin") not in ORIGINS:
        raise ValueError(f"bad origin: {it.get('origin')!r}")
    if it.get("verdict") not in VERDICTS:
        raise ValueError(f"bad verdict: {it.get('verdict')!r}")
    return {"src": [round(float(src[0]), 3), round(float(src[1]), 3)],
            "text": str(it.get("text") or "")[:200], "kind": str(it.get("kind") or "")[:30],
            "by": str(it.get("by") or "")[:10], "origin": it["origin"], "verdict": it["verdict"]}


def merge(old: dict[str, Any] | None, new: list[dict[str, Any]], user: str,
          now: str) -> dict[str, Any]:
    """Add new verdicts; each replaces older ones of its origin that overlap it by half."""
    items = list((old or {}).get("items", []))
    for raw in new:
        it = _clean(raw)
        items = [x for x in items if not (x.get("origin") == it["origin"]
                                          and overlap_share(x["src"], it["src"]) >= 0.5)]
        items.append({**it, "user": user, "at": now})
    return {"items": items}
