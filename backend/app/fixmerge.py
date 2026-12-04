"""Adding redo-note fixes to the ones already in an edit: the newest instruction wins.

A "put back" is applied after every cut, so an older put-back on the same words would
silently undo a newer cut (and an older cut would fight a newer put-back). Overlapping
fixes of the opposite kind are dropped; a caption fix replaces an older one on the same word.
"""

from __future__ import annotations

from typing import Any

KEYS = ("id", "kind", "src", "text", "new_text", "label")
OPPOSITE = {"cut": "restore", "restore": "cut"}


def _overlap(a: list[float] | None, b: list[float] | None) -> bool:
    return bool(a and b) and a[0] < b[1] and b[0] < a[1]  # type: ignore[index]


def merge(items: list[dict[str, Any]], picked: list[dict[str, Any]],
          ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(new item list, older items dropped because a picked fix replaces them)."""
    new = [{k: f.get(k) for k in KEYS} for f in picked]
    ids = {f["id"] for f in new}
    kept, dropped = [], []
    for it in items:
        if it["id"] in ids:
            continue
        replaced = any(
            (f["kind"] == OPPOSITE.get(it["kind"]) and _overlap(f["src"], it["src"]))
            or (f["kind"] == it["kind"] == "caption" and f["src"] == it["src"])
            for f in new)
        (dropped if replaced else kept).append(it)
    return kept + new, dropped
