"""Download file names: `<stem>_<n>.mp4`, the stem from the product (its typed file name, or
its short name folded to a-z0-9). See db.assign_file_name for the numbers."""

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
