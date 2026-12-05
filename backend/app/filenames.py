"""Download file names: `<stem>_<video id>.mp4`, the stem from the product (its typed file
name, or its short name folded to a-z0-9). Edits downloaded before video ids keep their old
`<stem>_<n>` name (jobs.file_name)."""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from . import products

MAX_STEM = 40


def fold(text: str) -> str:
    """"Rider Vest - Singlet Pria" -> "ridervestsingletpria" (accents dropped, a-z0-9 only)."""
    t = unicodedata.normalize("NFKD", text or "")
    t = "".join(ch for ch in t if not unicodedata.combining(ch)).lower()
    return re.sub(r"[^a-z0-9]", "", t)[:MAX_STEM]


def product_stem(p: dict[str, Any] | None, product_name: str | None) -> str | None:
    """The stem for an edit of this product: the typed file name, else the folded product
    name, else the folded name the edit was made with; None if there is nothing to name it by."""
    for s in ((p or {}).get("file_name"), (p or {}).get("name"), product_name):
        f = fold(s or "")
        if f:
            return f
    return None


def stem_for_job(job: dict[str, Any]) -> str | None:
    p = products.get(job["product_id"]) if job.get("product_id") else None
    return product_stem(p, job.get("product_name"))


def download_name(job: dict[str, Any]) -> str:
    if job.get("file_name"):
        return f"{job['file_name']}.mp4"
    vid = job.get("video_id")
    stem = stem_for_job(job)
    if stem and vid:
        return f"{stem}_{vid}.mp4"
    return f"{vid or job['id']}.mp4"
