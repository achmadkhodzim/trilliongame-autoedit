"""Products (P0001…) with any number of Shopee and TikTok links (L0001…), and the id
counters (P, L, V), in the dashboard's SQLite database. Stdlib only, so the engine and the
backend share one definition of the tables."""

from __future__ import annotations

import json
import os
import re
import sqlite3
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

SCHEMA = (Path(__file__).with_name("schema.sql")).read_text(encoding="utf-8")
PRODUCT_FIELDS = ("name", "title", "cover_title", "cover_title_source", "file_name",
                  "ref_photo", "note", "incomplete", "detect_prompt", "filled_from")
STAT_FIELDS = ("price", "sold_total", "sold_month", "revenue_month", "likes", "location",
               "listed_at", "rating", "is_ad", "creators", "commission", "commission_pct",
               "no_offer")
_SHORT_HOSTS = ("shp.ee", "shope.ee")
_UNSET: Any = object()


class LinkExists(Exception):  # noqa: N818 - reads as a sentence at the call site
    """A Shopee item that is already a link of another product."""

    def __init__(self, product_id: str, link_id: str) -> None:
        super().__init__(f"this link is already on product {product_id}")
        self.product_id = product_id
        self.link_id = link_id


def connect(db: Path) -> sqlite3.Connection:
    c = sqlite3.connect(db, timeout=30, check_same_thread=False)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    c.executescript(SCHEMA)
    return c


def next_id(c: sqlite3.Connection, prefix: str) -> str:
    """The next id for `prefix` (P0001, V10000 …). Never reused; the caller commits."""
    n = c.execute("INSERT INTO id_counters(prefix, last) VALUES (?, 1) ON CONFLICT(prefix) "
                  "DO UPDATE SET last = last + 1 RETURNING last", (prefix,)).fetchone()[0]
    return f"{prefix}{n:04d}"


def platform_of(url: str) -> str | None:
    try:
        host = (urlparse((url or "").strip()).hostname or "").lower()
    except ValueError:
        return None
    if "shopee." in host or host.endswith(_SHORT_HOSTS):
        return "shopee"
    if host == "tiktok.com" or host.endswith(".tiktok.com"):
        return "tiktok"
    return None


# ---------- links ----------

def _link(r: sqlite3.Row | None) -> dict[str, Any] | None:
    if r is None:
        return None
    d = dict(r)
    d["active"] = bool(d["active"])
    raw = d.pop("stats_json", None)
    d["stats"] = json.loads(raw) if raw else None
    d.setdefault("stats_at", None)
    d.setdefault("image", None)
    d.setdefault("item_title", None)
    return d


def get_link(c: sqlite3.Connection, lid: str) -> dict[str, Any] | None:
    return _link(c.execute("SELECT * FROM product_links WHERE id=?", (lid,)).fetchone())


def link_for_item(c: sqlite3.Connection, item_id: str) -> dict[str, Any] | None:
    return _link(c.execute("SELECT * FROM product_links WHERE item_id=?",
                           (str(item_id),)).fetchone())


def _links_of(c: sqlite3.Connection, pid: str) -> list[dict[str, Any]]:
    rows = c.execute("SELECT l.*, s.data AS stats_json, s.at AS stats_at, i.url AS image, "
                     "t.title AS item_title "
                     "FROM product_links l "
                     "LEFT JOIN link_stats s ON s.item_id = l.item_id "
                     "LEFT JOIN item_images i ON i.item_id = l.item_id "
                     "LEFT JOIN item_titles t ON t.item_id = l.item_id "
                     "WHERE l.product_id=? ORDER BY l.rowid", (pid,))
    return [_link(r) for r in rows]  # type: ignore[misc]


def shopee_page_url(shop_id: str, item_id: str) -> str:
    """The one form a Shopee link is kept in once its shop and item ids are known."""
    return f"https://shopee.co.id/product/{shop_id}/{item_id}"


_URL_IDS = (re.compile(r"shopee\.co\.id/(?:product|opaanlp)/(\d{1,20})/(\d{3,20})(?:[/?#]|$)"),
             re.compile(r"shopee\.co\.id/[^?#]*-i\.(\d{1,20})\.(\d{3,20})(?:[/?#]|$)"))


def shopee_ids_in_url(url: str | None) -> tuple[str, str] | None:
    """(shop id, item id) from a full Shopee product address; None for short links and others."""
    for rx in _URL_IDS:
        if m := rx.search(url or ""):
            return m.group(1), m.group(2)
    return None


def _add_link(c: sqlite3.Connection, pid: str, url: str, item_id: str | None,
              shop_id: str | None, seller: str | None) -> dict[str, Any]:
    platform = platform_of(url)
    if platform is None:
        raise ValueError(f"not a Shopee or TikTok link: {url[:80]}")
    if not c.execute("SELECT 1 FROM products WHERE id=?", (pid,)).fetchone():
        raise KeyError(pid)
    url = url.strip()
    item_id = str(item_id) if item_id else None
    shop_id = str(shop_id) if shop_id else None
    if item_id and (old := link_for_item(c, item_id)):
        if old["product_id"] != pid:
            raise LinkExists(old["product_id"], old["id"])
        shop = shop_id or old.get("shop_id")
        if platform == "shopee" and shop:
            url = shopee_page_url(shop, item_id)
        c.execute("UPDATE product_links SET url=?, shop_id=COALESCE(?, shop_id), "
                  "seller=COALESCE(?, seller) WHERE id=?", (url, shop_id, seller, old["id"]))
        return get_link(c, old["id"])  # type: ignore[return-value]
    if platform == "shopee" and item_id and shop_id:
        url = shopee_page_url(shop_id, item_id)
    lid = next_id(c, "L")
    c.execute("INSERT INTO product_links (id, product_id, platform, url, seller, item_id, "
              "shop_id, active, created) VALUES (?,?,?,?,?,?,?,1,?)",
              (lid, pid, platform, url, seller, item_id, shop_id, time.time()))
    return get_link(c, lid)  # type: ignore[return-value]


def canonicalize_links(c: sqlite3.Connection) -> int:
    """Shopee links whose shop and item ids are known take the shopee.co.id/product/<shop>/<item>
    form (short and affiliate links pasted before that rule). Returns how many changed."""
    rows = c.execute("SELECT id, url, shop_id, item_id FROM product_links WHERE platform='shopee' "
                     "AND item_id IS NOT NULL AND shop_id IS NOT NULL").fetchall()
    n = 0
    for r in rows:
        want = shopee_page_url(r["shop_id"], r["item_id"])
        if r["url"] != want:
            c.execute("UPDATE product_links SET url=? WHERE id=?", (want, r["id"]))
            n += 1
    c.commit()
    return n


def add_link(c: sqlite3.Connection, pid: str, url: str, *, item_id: str | None = None,
             shop_id: str | None = None, seller: str | None = None) -> dict[str, Any]:
    """Add a link to a product. A Shopee item already on this product is refreshed (same
    link id); on another product it raises LinkExists."""
    try:
        lk = _add_link(c, pid, url, item_id, shop_id, seller)
    except Exception:
        c.rollback()
        raise
    c.commit()
    return lk


def update_link(c: sqlite3.Connection, lid: str, *, seller: Any = _UNSET,
                active: Any = _UNSET) -> dict[str, Any]:
    if not get_link(c, lid):
        raise KeyError(lid)
    if seller is not _UNSET:
        c.execute("UPDATE product_links SET seller=? WHERE id=?", (seller, lid))
    if active is not _UNSET:
        c.execute("UPDATE product_links SET active=? WHERE id=?", (int(bool(active)), lid))
    c.commit()
    return get_link(c, lid)  # type: ignore[return-value]


def move_link(c: sqlite3.Connection, lid: str, pid: str) -> dict[str, Any]:
    if not get_link(c, lid):
        raise KeyError(lid)
    if not c.execute("SELECT 1 FROM products WHERE id=?", (pid,)).fetchone():
        raise KeyError(pid)
    c.execute("UPDATE product_links SET product_id=? WHERE id=?", (pid, lid))
    c.commit()
    return get_link(c, lid)  # type: ignore[return-value]


def delete_link(c: sqlite3.Connection, lid: str) -> None:
    c.execute("DELETE FROM product_links WHERE id=?", (lid,))
    c.commit()


# ---------- Shopee item stats ----------

def item_stats(c: sqlite3.Connection, item_id: str) -> tuple[dict[str, Any], float] | None:
    r = c.execute("SELECT data, at FROM link_stats WHERE item_id=?", (str(item_id),)).fetchone()
    return (json.loads(r["data"]), r["at"]) if r else None


def save_item_stats(c: sqlite3.Connection, item_id: str, stats: dict[str, Any],
                    at: float) -> dict[str, Any]:
    """Merge `stats` into the latest numbers of a Shopee item: keys outside STAT_FIELDS are
    dropped and None never overwrites a stored value. A `no_offer` result drops the stored
    commission, pct and creators. `at` (capture time) only moves forward: the newer of the
    stored and the given time is kept. Read-merge-write is one transaction. Returns the merged
    stats."""
    if not c.in_transaction:
        c.execute("BEGIN IMMEDIATE")  # no other writer can merge in between
    try:
        old = item_stats(c, item_id)
        merged = dict(old[0]) if old else {}
        merged.update({k: v for k, v in stats.items() if k in STAT_FIELDS and v is not None})
        if stats.get("no_offer"):
            for k in ("commission", "commission_pct", "creators"):
                merged.pop(k, None)
        captured = at
        at = max(at, old[1]) if old and old[1] is not None else at
        c.execute("INSERT INTO link_stats(item_id, data, at) VALUES (?,?,?) "
                  "ON CONFLICT(item_id) DO UPDATE SET data=excluded.data, at=excluded.at",
                  (str(item_id), json.dumps(merged), at))
        if stats.get("sold_month") is not None:
            _record_history(c, str(item_id), old, merged, captured)
    except Exception:
        c.rollback()
        raise
    c.commit()
    return merged


def _day(at: float) -> str:
    return time.strftime("%Y-%m-%d", time.localtime(at))


def _record_history(c: sqlite3.Connection, item_id: str,
                    old: tuple[dict[str, Any], float] | None, merged: dict[str, Any],
                    at: float) -> None:
    """One sales reading per item per local day; call inside save_item_stats' transaction.
    The first reading of an item that already had numbers keeps those as its first row, so the
    next read already has something to compare with. A capture older than the newest row is
    left out of the history."""
    newest = c.execute("SELECT MAX(at) FROM link_stats_history WHERE item_id=?",
                       (item_id,)).fetchone()[0]
    if newest is None and old and old[0].get("sold_month") is not None and old[1] is not None:
        c.execute("INSERT OR IGNORE INTO link_stats_history(item_id, day, data, at) "
                  "VALUES (?,?,?,?)", (item_id, _day(old[1]), json.dumps(old[0]), old[1]))
        newest = old[1]
    if newest is not None and at < newest:
        return
    c.execute("INSERT INTO link_stats_history(item_id, day, data, at) VALUES (?,?,?,?) "
              "ON CONFLICT(item_id, day) DO UPDATE SET data=excluded.data, at=excluded.at",
              (item_id, _day(at), json.dumps(merged), at))


def previous_stats(c: sqlite3.Connection) -> dict[str, tuple[dict[str, Any], float]]:
    """{item_id: (numbers, at)}: the sales reading of the day before the item's latest sales
    reading (reads without sales, such as an offer page, don't move it); items with sales read
    on one day only are left out."""
    out: dict[str, tuple[dict[str, Any], float]] = {}
    seen: set[str] = set()
    for r in c.execute("SELECT item_id, data, at FROM link_stats_history "
                       "ORDER BY item_id, day DESC"):
        iid = r["item_id"]
        if iid not in seen:
            seen.add(iid)  # the newest day: the reading the numbers show now
        elif iid not in out:
            out[iid] = (json.loads(r["data"]), r["at"])
    return out


# ---------- Shopee item photos ----------

_IMAGE_ID = re.compile(r"[A-Za-z0-9_-]{8,120}")


def shopee_image_url(image: str | None) -> str | None:
    """The https URL of a Shopee item photo, from a CDN URL (susercontent.com, or
    cf.shopee.co.id as older tools wrote it; `@resize…`/`.webp` suffixes ignored) or a bare
    image id as Shopee's API gives it. A `_tn` thumbnail suffix is dropped: the page adds it
    for small previews. None for anything else, so only Shopee's CDN is linked."""
    v = (image or "").strip()
    m = re.match(r"https?://(?:[a-z0-9.-]*\.susercontent\.com|cf\.shopee\.co\.id)/file/"
                 r"([A-Za-z0-9_-]+)", v)
    iid = m[1] if m else v
    iid = re.sub(r"_tn$", "", iid)
    if not _IMAGE_ID.fullmatch(iid):
        return None
    return f"https://down-id.img.susercontent.com/file/{iid}"


def save_item_image(c: sqlite3.Connection, item_id: str, image: str | None) -> str | None:
    """Remember a Shopee item's main photo; a missing or foreign image changes nothing.
    Returns the stored URL."""
    url = shopee_image_url(image)
    if not url or not item_id:
        return None
    c.execute("INSERT INTO item_images(item_id, url, at) VALUES (?,?,?) "
              "ON CONFLICT(item_id) DO UPDATE SET url=excluded.url, at=excluded.at",
              (str(item_id), url, time.time()))
    c.commit()
    return url


def save_item_title(c: sqlite3.Connection, item_id: str, title: str | None) -> str | None:
    """Remember a Shopee item's own listing title (one seller's name for the product, which
    differs per link); a blank title changes nothing. Returns the stored title."""
    t = " ".join((title or "").split())[:255]
    if not t or not item_id:
        return None
    c.execute("INSERT INTO item_titles(item_id, title, at) VALUES (?,?,?) "
              "ON CONFLICT(item_id) DO UPDATE SET title=excluded.title, at=excluded.at",
              (str(item_id), t, time.time()))
    c.commit()
    return t


# ---------- products ----------

def _product(c: sqlite3.Connection, r: sqlite3.Row | None) -> dict[str, Any] | None:
    if r is None:
        return None
    d = dict(r)
    d["incomplete"] = bool(d["incomplete"])
    d["links"] = _links_of(c, d["id"])
    first = next((lk for lk in d["links"] if lk["platform"] == "shopee" and lk["active"]),
                 None)
    d["url"] = first["url"] if first else None
    d["item_id"] = first["item_id"] if first else None
    d["shop_id"] = first["shop_id"] if first else None
    return d


def get_product(c: sqlite3.Connection, pid: str) -> dict[str, Any] | None:
    return _product(c, c.execute("SELECT * FROM products WHERE id=?", (pid,)).fetchone())


def list_products(c: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = c.execute("SELECT * FROM products ORDER BY updated DESC, rowid DESC").fetchall()
    return [_product(c, r) for r in rows]  # type: ignore[misc]


def find_by_name(c: sqlite3.Connection, name: str) -> dict[str, Any] | None:
    return _product(c, c.execute("SELECT * FROM products WHERE name=? ORDER BY rowid LIMIT 1",
                                 (name,)).fetchone())


def _save(c: sqlite3.Connection, entry: dict[str, Any], created: float | None = None) -> str:
    now = time.time()
    vals = {k: entry.get(k) for k in PRODUCT_FIELDS}
    vals["incomplete"] = int(bool(vals["incomplete"]))
    pid = entry.get("id")
    if pid and c.execute("SELECT 1 FROM products WHERE id=?", (pid,)).fetchone():
        sets = ",".join(f"{k}=?" for k in vals)
        c.execute(f"UPDATE products SET {sets}, updated=? WHERE id=?",
                  [*vals.values(), now, pid])
        return pid
    pid = pid or next_id(c, "P")
    cols = ",".join(vals)
    c.execute(f"INSERT INTO products (id, {cols}, created, updated) "
              f"VALUES (?, {','.join('?' * len(vals))}, ?, ?)",
              [pid, *vals.values(), created or now, now])
    return pid


def save_product(c: sqlite3.Connection, entry: dict[str, Any]) -> dict[str, Any]:
    """Insert (new P id) when `entry` has no id, else update. Only PRODUCT_FIELDS are
    written; links and the derived url/item_id/shop_id are ignored."""
    pid = _save(c, entry)
    c.commit()
    return get_product(c, pid)  # type: ignore[return-value]


def delete_product(c: sqlite3.Connection, pid: str) -> None:
    c.execute("DELETE FROM product_links WHERE product_id=?", (pid,))
    c.execute("DELETE FROM products WHERE id=?", (pid,))
    c.commit()


# ---------- the old catalog files ----------

def import_legacy(c: sqlite3.Connection, products_dir: Path) -> int:
    """Once, while the products table is empty: each old `products/<item id>.json` becomes a
    product with one Shopee link, oldest file first, in one transaction; the files then move
    to `products/legacy/` (kept)."""
    if c.execute("SELECT 1 FROM products LIMIT 1").fetchone() or not products_dir.is_dir():
        return 0
    files = []
    for f in sorted(products_dir.glob("*.json"), key=lambda p: p.stat().st_mtime):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(d, dict) and d.get("id"):
            files.append((f, d))
    if not files:
        return 0
    try:
        for f, d in files:
            pid = _save(c, {k: d.get(k) for k in PRODUCT_FIELDS}, created=f.stat().st_mtime)
            if d.get("url") and platform_of(d["url"]):
                _add_link(c, pid, d["url"], str(d["id"]), d.get("shop_id"), None)
        c.commit()
    except Exception:
        c.rollback()
        raise
    legacy = products_dir / "legacy"
    legacy.mkdir(exist_ok=True)
    for f, _ in files:
        os.replace(f, legacy / f.name)
    return len(files)
