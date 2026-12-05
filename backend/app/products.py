"""Product library: products (P0001…) and their links in the dashboard database, shared with
the engine through `afstore`. Photos stay files under $MEDIA_ROOT/products."""

from __future__ import annotations

import sqlite3
from contextlib import closing
from typing import Any

from afstore import products as store

from .config import db_path


def db() -> closing[sqlite3.Connection]:
    return closing(store.connect(db_path()))


def list_products() -> list[dict[str, Any]]:
    with db() as c:
        return store.list_products(c)


def get(pid: str) -> dict[str, Any] | None:
    """A product by id, or by the Shopee item id of one of its links (old job records)."""
    if not pid:
        return None
    with db() as c:
        if p := store.get_product(c, pid):
            return p
        lk = store.link_for_item(c, pid)
        return store.get_product(c, lk["product_id"]) if lk else None


def save(entry: dict[str, Any]) -> dict[str, Any]:
    with db() as c:
        return store.save_product(c, entry)


def delete(pid: str) -> None:
    with db() as c:
        store.delete_product(c, pid)


def find_by_name(name: str) -> dict[str, Any] | None:
    with db() as c:
        return store.find_by_name(c, name)
