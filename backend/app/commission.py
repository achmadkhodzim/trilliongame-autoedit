"""Shopee affiliate commission report (CSV): parse it into line dicts, keep them per source."""

from __future__ import annotations

import csv
import io
import json
import threading
import time
from typing import Any

from afstore import products as store

from . import accounts, db
from .errors import coded

# Shopee's own spelling, typos included ("Tipe toko.", "Nama Barange", ...).
HEADER: tuple[str, ...] = (
    "ID Pemesanan", "Status Pesanan", "Kode Pesanan Affiliate", "Waktu Pemesanan",
    "Waktu Terselesaikan", "Waktu Klik", "Nama Toko", "ID Shop", "Tipe toko.", "ID Barang",
    "Nama Barange", "ID Model", "Tipe Produk", "ID Promosi", "L1 Kategori Global",
    "L2 Kategori Global", "L3 Kategori Global", "Harga(Rp)", "Jumlah", "Tipe Penawaran",
    "Kampanye Partnerr", "Nilai Pembelian(Rp)", "Jumlah Pengembalian Dana(Rp)",
    "Persentase Komisi Shopee pada Produk", "Komisi Barang Shopee(Rp)",
    "Persentase Komisi XTRA pada Produk", "Komisi XTRA Produk(Rp)",
    "Total Komisi per Produk(Rp)", "Komisi Shopee per Pesanan(Rp)",
    "Komisi XTRA per Pesanan(Rp)", "Total Komisi per Pesanan(Rp)", "Nama MCN Terhubung",
    "ID Kontrak MCN", "Persentase Biaya Manajemen MCN", "Biaya Manajemen MCN(Rp)",
    "Persentase Pembagian Komisi Affiliate", "Komisi Bersih Affiliate (Rp)",
    "Status Produk Affiliate", "Catatan Produk", "Tipe Pesanan", "Status Pemebelian",
    "Tag_link1", "Tag_link2", "Tag_link3", "Tag_link4", "Tag_link5", "Platform", "Content Type",
)

REQUIRED: tuple[str, ...] = (
    "ID Pemesanan", "ID Barang", "ID Model", "Waktu Pemesanan", "Status Pesanan",
    "Nilai Pembelian(Rp)", "Total Komisi per Produk(Rp)",
)

_STATUS = {"Tertunda": "pending", "Belum Dibayar": "unpaid", "Dibatalkan": "cancelled"}


class ReportError(Exception):
    """The file is not a Shopee commission report. Carries `code` and `params`."""


def _num(text: str | None) -> float:
    t = (text or "").strip().replace("%", "").replace(",", "")
    if t in ("", "--"):
        return 0.0
    try:
        return float(t)
    except ValueError:
        return 0.0


def _s(row: dict[str, str], key: str) -> str:
    return (row.get(key) or "").strip()


def parse_report(data: bytes) -> list[dict[str, Any]]:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise coded(ReportError("This is not a Shopee commission report"),
                    "commission_csv_bad", missing=", ".join(REQUIRED)) from None
    reader = csv.DictReader(io.StringIO(text, newline=""))
    have = set(reader.fieldnames or [])
    missing = [h for h in REQUIRED if h not in have]
    if missing:
        raise coded(ReportError("This is not a Shopee commission report; missing columns: "
                                + ", ".join(missing)),
                    "commission_csv_bad", missing=", ".join(missing))
    out: list[dict[str, Any]] = []
    for row in reader:
        if not _s(row, "ID Pemesanan"):
            continue
        raw_status = _s(row, "Status Pesanan")
        out.append({
            "order_id": _s(row, "ID Pemesanan"),
            "item_id": _s(row, "ID Barang"),
            "model_id": _s(row, "ID Model"),
            "order_time": _s(row, "Waktu Pemesanan"),
            "click_time": _s(row, "Waktu Klik") or None,
            "status": _STATUS.get(raw_status, "completed"),
            "status_raw": raw_status,
            "note": _s(row, "Catatan Produk"),
            "shop_id": _s(row, "ID Shop"),
            "shop_name": _s(row, "Nama Toko"),
            "shop_type": "Mall" if "Mall" in _s(row, "Tipe toko.") else "Preferred",
            "item_name": _s(row, "Nama Barange"),
            "l1": _s(row, "L1 Kategori Global"),
            "l2": _s(row, "L2 Kategori Global"),
            "l3": _s(row, "L3 Kategori Global"),
            "price": _num(row.get("Harga(Rp)")),
            "qty": int(_num(row.get("Jumlah"))),
            "offer": _s(row, "Tipe Penawaran"),
            "campaign": _s(row, "Kampanye Partnerr"),
            "sales": _num(row.get("Nilai Pembelian(Rp)")),
            "refund": _num(row.get("Jumlah Pengembalian Dana(Rp)")),
            "pct_shopee": _num(row.get("Persentase Komisi Shopee pada Produk")),
            "pct_xtra": _num(row.get("Persentase Komisi XTRA pada Produk")),
            "com_shopee": _num(row.get("Komisi Barang Shopee(Rp)")),
            "com_xtra": _num(row.get("Komisi XTRA Produk(Rp)")),
            "commission": _num(row.get("Total Komisi per Produk(Rp)")),
            "net_commission": _num(row.get("Komisi Bersih Affiliate (Rp)")),
            "buyer": "new" if _s(row, "Status Pemebelian") == "Baru" else "existing",
            "platform": _s(row, "Platform"),
            "content_type": _s(row, "Content Type"),
            "tag1": _s(row, "Tag_link1"), "tag2": _s(row, "Tag_link2"),
            "tag3": _s(row, "Tag_link3"), "tag4": _s(row, "Tag_link4"),
            "tag5": _s(row, "Tag_link5"),
            "raw": {h: row.get(h) or "" for h in HEADER},
        })
    return out


# ---- storage: sources, idempotent upsert, peeks --------------------------------------------

PEEK_TTL = 7200  # seconds a "just look" upload stays in memory

_FIELDS: tuple[str, ...] = (
    "order_id", "item_id", "model_id", "order_time", "click_time", "status", "status_raw",
    "note", "shop_id", "shop_name", "shop_type", "item_name", "l1", "l2", "l3", "price", "qty",
    "offer", "campaign", "sales", "refund", "pct_shopee", "pct_xtra", "com_shopee", "com_xtra",
    "commission", "net_commission", "buyer", "platform", "content_type",
    "tag1", "tag2", "tag3", "tag4", "tag5", "raw",
)
_KEY = ("order_id", "item_id", "model_id")
_peeks: dict[str, tuple[str, list[dict[str, Any]], float]] = {}
_peek_lock = threading.Lock()


def _not_found(sid: str) -> LookupError:
    return coded(LookupError(f"Report source not found: {sid}"), "source_not_found")


def _name_taken(name: str) -> ValueError:
    return coded(ValueError(f"A source named {name} already exists"),
                 "source_name_taken", name=name)


def _check_name(c: Any, name: str, except_id: str | None = None) -> str:
    name = (name or "").strip()
    if not name:
        raise coded(ValueError("Name is required"), "name_required")
    taken = c.execute("SELECT 1 FROM commission_sources WHERE lower(name)=lower(?) AND id IS NOT ?",
                      (name, except_id)).fetchone()
    if taken:
        raise _name_taken(name)
    return name


def _source(c: Any, sid: str) -> dict[str, Any]:
    r = c.execute("SELECT * FROM commission_sources WHERE id=?", (sid,)).fetchone()
    if not r:
        raise _not_found(sid)
    return dict(r)


def list_sources() -> list[dict[str, Any]]:
    with db.conn() as c:
        rows = c.execute(
            "SELECT s.id, s.name, s.account_id, a.name AS account_name, "
            "COUNT(l.order_id) AS lines, MIN(l.order_time) AS first, "
            "MAX(l.order_time) AS last, MAX(l.updated_at) AS updated "
            "FROM commission_sources s LEFT JOIN accounts a ON a.id = s.account_id "
            "LEFT JOIN commission_lines l ON l.source_id = s.id GROUP BY s.id "
            "ORDER BY s.account_id IS NULL, s.name COLLATE NOCASE, s.id").fetchall()
    return [dict(r) for r in rows]


def _with_stats(sid: str) -> dict[str, Any]:
    return next(s for s in list_sources() if s["id"] == sid)


def source_for_account(account_id: str) -> dict[str, Any]:
    acc = accounts.get_account(account_id)
    if not acc:
        raise coded(LookupError("account not found"), "account_not_found")
    with db.conn() as c:
        r = c.execute("SELECT id FROM commission_sources WHERE account_id=?",
                      (account_id,)).fetchone()
        if r:
            sid = r["id"]
        else:
            sid = store.next_id(c, "CS")
            c.execute("INSERT INTO commission_sources(id, name, account_id, created) "
                      "VALUES (?,?,?,?)", (sid, acc["name"], account_id, time.time()))
    return _with_stats(sid)


def create_source(name: str) -> dict[str, Any]:
    with db.conn() as c:
        name = _check_name(c, name)
        sid = store.next_id(c, "CS")
        c.execute("INSERT INTO commission_sources(id, name, account_id, created) "
                  "VALUES (?,?,NULL,?)", (sid, name, time.time()))
    return _with_stats(sid)


def rename_source(sid: str, name: str) -> dict[str, Any]:
    with db.conn() as c:
        _source(c, sid)
        name = _check_name(c, name, sid)
        c.execute("UPDATE commission_sources SET name=? WHERE id=?", (name, sid))
    return _with_stats(sid)


def delete_source(sid: str) -> None:
    with db.conn() as c:
        _source(c, sid)
        c.execute("DELETE FROM commission_lines WHERE source_id=?", (sid,))
        c.execute("DELETE FROM commission_sources WHERE id=?", (sid,))


def _values(ln: dict[str, Any]) -> tuple[Any, ...]:
    return tuple(json.dumps(ln[f], ensure_ascii=False, sort_keys=True) if f == "raw" else ln[f]
                 for f in _FIELDS)


def save_lines(sid: str, lines: list[dict[str, Any]], now: float) -> dict[str, int]:
    """Upsert by (source, order, item, model); never deletes. An existing line counts as
    updated when any parsed field (raw included) differs; then only `updated_at` moves."""
    out = {"new": 0, "updated": 0, "same": 0}
    cols = ", ".join(_FIELDS)
    marks = ", ".join("?" for _ in _FIELDS)
    sets = ", ".join(f"{f}=?" for f in _FIELDS if f not in _KEY)
    with db.conn() as c:
        _source(c, sid)
        for ln in lines:
            key = (sid, ln["order_id"], ln["item_id"], ln["model_id"])
            old = c.execute(f"SELECT {cols} FROM commission_lines WHERE source_id=? "
                            "AND order_id=? AND item_id=? AND model_id=?", key).fetchone()
            vals = _values(ln)
            if old is None:
                c.execute(f"INSERT INTO commission_lines(source_id, {cols}, imported_at, "
                          f"updated_at) VALUES (?, {marks}, ?, ?)", (sid, *vals, now, now))
                out["new"] += 1
            elif tuple(old) == vals:
                out["same"] += 1
            else:
                new = tuple(v for f, v in zip(_FIELDS, vals, strict=True) if f not in _KEY)
                c.execute(f"UPDATE commission_lines SET {sets}, updated_at=? WHERE source_id=? "
                          "AND order_id=? AND item_id=? AND model_id=?", (*new, now, *key))
                out["updated"] += 1
    return out


def load_lines(source: str, since: str | None, until: str | None) -> list[dict[str, Any]]:
    """Lines of one source, or of every app-account source for "all". Bounds are inclusive
    local time text."""
    q = ("SELECT l.*, s.account_id AS account_id FROM commission_lines l "
         "JOIN commission_sources s ON s.id = l.source_id WHERE ")
    args: list[Any] = []
    if source == "all":
        q += "s.account_id IS NOT NULL"
    else:
        q += "l.source_id = ?"
        args.append(source)
    if since:
        q += " AND l.order_time >= ?"
        args.append(since)
    if until:
        q += " AND l.order_time <= ?"
        args.append(until)
    with db.conn() as c:
        rows = c.execute(q + " ORDER BY l.order_time, l.order_id, l.item_id, l.model_id",
                         args).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["raw"] = json.loads(d["raw"] or "{}")
        d.pop("imported_at", None)
        d.pop("updated_at", None)
        out.append(d)
    return out


def set_peek(uid: str, name: str, lines: list[dict[str, Any]], now: float) -> None:
    with _peek_lock:
        _peeks[uid] = (name, lines, now)


def get_peek(uid: str, now: float) -> tuple[str, list[dict[str, Any]]] | None:
    with _peek_lock:
        got = _peeks.get(uid)
        if got is None:
            return None
        if now - got[2] > PEEK_TTL:
            del _peeks[uid]
            return None
        return got[0], got[1]
