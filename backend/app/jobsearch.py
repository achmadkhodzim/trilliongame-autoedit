"""Date-range and search-word filter for the jobs list."""

from pathlib import Path
from typing import Any


def filter_jobs(jobs: list[dict[str, Any]], since: float | None, until: float | None,
                q: str | None, account_names: dict[str, str],
                cover_titles: dict[str, str]) -> list[dict[str, Any]]:
    """Keep jobs with since <= created < until (each bound optional) whose file name,
    video id, product name, account name or cover title contain every word of q."""
    words = (q or "").lower().split()
    out = []
    for j in jobs:
        created = j.get("created") or 0
        if (since is not None and created < since) or (until is not None and created >= until):
            continue
        if words:
            hay = " ".join([
                Path(j.get("video") or "").stem, j.get("video_id") or "",
                j.get("product_name") or "", account_names.get(j.get("account_id") or "", ""),
                cover_titles.get(j.get("product_id") or "", ""),
            ]).lower()
            if not all(w in hay for w in words):
                continue
        out.append(j)
    return out
