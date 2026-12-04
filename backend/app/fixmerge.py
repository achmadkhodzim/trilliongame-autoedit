"""Adding redo-note fixes to the ones already in an edit: the newest instruction wins.

A "put back" is applied after every cut, so an older put-back on the same words would
silently undo a newer cut (and an older cut would fight a newer put-back). Overlapping
fixes of the opposite kind are dropped; a caption fix replaces an older one on the same word.
A hand edit from the timeline (``"by": "timeline"``) is a range the user drew: a note fix
only takes its own range out of it, the rest of the hand edit stays.
"""

from __future__ import annotations

import hashlib
from typing import Any

KEYS = ("id", "kind", "src", "text", "new_text", "label")
OPPOSITE = {"cut": "restore", "restore": "cut"}
TIMELINE = "timeline"
MIN_SLIVER = 0.02  # same as the engine's handedit.MIN_SLIVER


def _overlap(a: list[float] | None, b: list[float] | None) -> bool:
    return bool(a and b) and a[0] < b[1] and b[0] < a[1]  # type: ignore[index]


def _t(x: float) -> str:
    tenths = round(x * 10)
    return f"{tenths // 600}:{tenths % 600 / 10:04.1f}"


def _piece(it: dict[str, Any], s: float, e: float) -> dict[str, Any]:
    """What is left of a timeline hand edit after a note fix took part of it."""
    kind = it["kind"]
    verb = "Cut" if kind == "cut" else "Put back"
    return {
        **it,
        "id": hashlib.sha1(f"{TIMELINE}:{kind}:{s:.3f}:{e:.3f}".encode()).hexdigest()[:10],
        "src": [round(s, 3), round(e, 3)],
        "text": "",
        "label": f"{verb} part of the take (take {_t(s)}–{_t(e)})",
    }


def _trim(it: dict[str, Any], rng: list[float]) -> list[dict[str, Any]]:
    """``it`` (a timeline cut/put-back) without ``rng``: up to two pieces, slivers dropped."""
    s, e = float(it["src"][0]), float(it["src"][1])
    parts = [(s, min(e, float(rng[0]))), (max(s, float(rng[1])), e)]
    return [_piece(it, a, b) for a, b in parts if b - a >= MIN_SLIVER]


def merge(items: list[dict[str, Any]], picked: list[dict[str, Any]],
          ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(new item list, older items dropped because a picked fix replaces them).

    A timeline hand edit that a picked fix only partly covers is trimmed, not dropped; the
    trimmed original is reported as dropped and its pieces stay in the list.
    """
    new = [{k: f.get(k) for k in KEYS} for f in picked]
    ids = {f["id"] for f in new}
    kept, dropped = [], []
    for it in items:
        if it["id"] in ids:
            continue
        if it.get("by") == TIMELINE and it.get("kind") in OPPOSITE and it.get("src"):
            pieces = [it]
            for f in new:
                if f["kind"] == OPPOSITE[it["kind"]] and f.get("src"):
                    pieces = [p for q in pieces
                              for p in (_trim(q, f["src"]) if _overlap(f["src"], q["src"])
                                        else [q])]
            if pieces != [it]:
                dropped.append(it)
            kept += pieces
            continue
        replaced = any(
            (f["kind"] == OPPOSITE.get(it["kind"]) and _overlap(f["src"], it["src"]))
            or (f["kind"] == it["kind"] == "caption" and f["src"] == it["src"])
            for f in new)
        (dropped if replaced else kept).append(it)
    return kept + new, dropped
