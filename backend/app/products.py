"""Product library = the engine's catalog files ($MEDIA_ROOT/products/<id>.json)."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from .config import products_dir

ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _path(pid: str) -> Path:
    if not ID_RE.match(pid):
        raise KeyError(pid)
    return products_dir() / f"{pid}.json"


def list_products() -> list[dict[str, Any]]:
    out = []
    for p in sorted(products_dir().glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
        if p.stem == "last_match":
            continue
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            continue
        if isinstance(d, dict) and d.get("id"):
            out.append(d)
    return out


def get(pid: str) -> dict[str, Any] | None:
    try:
        p = _path(pid)
    except KeyError:
        return None
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


def save(entry: dict[str, Any]) -> None:
    _path(entry["id"]).write_text(json.dumps(entry, ensure_ascii=False, indent=1),
                                  encoding="utf-8")


def delete(pid: str) -> None:
    _path(pid).unlink(missing_ok=True)


def find_by_name(name: str) -> dict[str, Any] | None:
    return next((p for p in list_products() if p.get("name") == name), None)
