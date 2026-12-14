"""Shopee affiliate commission report (CSV): parse it into line dicts, keep them per source."""

from __future__ import annotations

import csv
import io
import json
import re
import threading
import time
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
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


def _cols(raw: bool) -> str:
    return "l.*" if raw else ", ".join(f"l.{f}" for f in _FIELDS if f != "raw")


def load_lines(source: str, since: str | None, until: str | None,
               raw: bool = True) -> list[dict[str, Any]]:
    """Lines of one source, or of every app-account source for "all". `since` is inclusive and
    `until` exclusive (local time text). `raw=False` skips the raw row (summaries never read it)."""
    q = (f"SELECT {_cols(raw)}, s.account_id AS account_id FROM commission_lines l "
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
        q += " AND l.order_time < ?"
        args.append(until)
    with db.conn() as c:
        rows = c.execute(q + " ORDER BY l.order_time, l.order_id, l.item_id, l.model_id",
                         args).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        if raw:
            d["raw"] = json.loads(d["raw"] or "{}")
        d.pop("imported_at", None)
        d.pop("updated_at", None)
        out.append(d)
    return out


def source_span(source: str) -> tuple[str | None, str | None]:
    """First and last order time of one source (or of every app-account source for "all")."""
    q = ("SELECT MIN(NULLIF(l.order_time, '')) AS first, MAX(NULLIF(l.order_time, '')) AS last "
         "FROM commission_lines l JOIN commission_sources s ON s.id = l.source_id WHERE ")
    args: list[Any] = []
    if source == "all":
        q += "s.account_id IS NOT NULL"
    else:
        q += "l.source_id = ?"
        args.append(source)
    with db.conn() as c:
        r = c.execute(q, args).fetchone()
    return r["first"], r["last"]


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


# ---- summary: pure aggregation -------------------------------------------------------------

COUNTED = ("pending", "completed")
CHANNELS = ("live", "video", "social", "other")
_SOCIAL = re.compile(r"facebook|instagram|tiktok|youtube|whatsapp|telegram|twitter|social")
_DELAY = (("1m", 1), ("5m", 5), ("15m", 15), ("1h", 60), ("1d", 1440))
_TIME = "%Y-%m-%d %H:%M:%S"


@dataclass(frozen=True)
class Filters:
    since: str | None = None
    until: str | None = None
    shop_id: str | None = None
    l1: str | None = None
    l2: str | None = None
    status: str | None = None
    offer: str | None = None
    buyer: str | None = None
    pct_min: float | None = None
    pct_max: float | None = None
    pct_lt: float | None = None
    channel: str | None = None
    mine: bool = False


def channel_of(platform: str) -> str:
    p = (platform or "").lower()
    if "live" in p:
        return "live"
    if "video" in p:
        return "video"
    if _SOCIAL.search(p):
        return "social"
    return "other"


def _pct(ln: dict[str, Any]) -> float:
    return round(ln["pct_shopee"] + ln["pct_xtra"], 2)


def _keep(ln: dict[str, Any], f: Filters, match: dict[str, dict] | None) -> bool:
    if f.shop_id and ln["shop_id"] != f.shop_id:
        return False
    if f.l1 and ln["l1"] != f.l1:
        return False
    if f.l2 and ln["l2"] != f.l2:
        return False
    if f.offer and ln["offer"] != f.offer:
        return False
    if f.buyer and ln["buyer"] != f.buyer:
        return False
    if f.channel and channel_of(ln["platform"]) != f.channel:
        return False
    if f.pct_min is not None and _pct(ln) < f.pct_min:
        return False
    if f.pct_max is not None and _pct(ln) > f.pct_max:
        return False
    if f.pct_lt is not None and _pct(ln) >= f.pct_lt:
        return False
    return not (f.mine and match is not None and ln["item_id"] not in match)


def _pc(part: float, whole: float) -> float:
    return round(part / whole * 100, 1) if whole else 0


def _counted(lines: list[dict[str, Any]], f: Filters) -> list[dict[str, Any]]:
    want = (f.status,) if f.status else COUNTED
    return [x for x in lines if x["status"] in want]


def _tiles(lines: list[dict[str, Any]], f: Filters,
           match: dict[str, dict] | None) -> dict[str, Any]:
    cnt = _counted(lines, f)
    sales = sum(x["sales"] for x in cnt)
    com = sum(x["commission"] for x in cnt)
    cancelled = [x for x in lines if x["status"] == "cancelled"]
    unpaid = [x for x in lines if x["status"] == "unpaid"]
    mine = None
    matched = None
    if match is not None:
        mine = round(sum(x["commission"] for x in cnt if x["item_id"] in match))
        matched = len({x["item_id"] for x in lines if x["item_id"] in match})
    return {
        "orders": len({x["order_id"] for x in cnt}),
        "items_sold": sum(x["qty"] for x in cnt),
        "sales": round(sales),
        "commission": round(com),
        "rate": _pc(com, sales),
        "new_buyers": len({x["order_id"] for x in cnt if x["buyer"] == "new"}),
        "cancelled_lines": len(cancelled),
        "cancelled_orders": len({x["order_id"] for x in cancelled}),
        "cancelled_value": round(sum(x["refund"] for x in cancelled)),
        "refund": round(sum(x["refund"] for x in lines)),
        "unpaid_orders": len({x["order_id"] for x in unpaid}),
        "unpaid_sales": round(sum(x["sales"] for x in unpaid)),
        "mine_commission": mine,
        "matched_products": matched,
    }


def _series(cnt: list[dict[str, Any]],
            force: str | None = None) -> tuple[dict[str, Any], list[dict[str, Any]] | None]:
    """Hourly points when at most one day has orders, else daily; `force="day"` keeps them daily."""
    days = sorted({x["order_time"][:10] for x in cnt})
    if force != "day" and len(days) <= 1:
        keys = [f"{h:02d}" for h in range(24)]
        of = lambda x: x["order_time"][11:13]  # noqa: E731
        unit = "hour"
    else:
        d0 = datetime.strptime(days[0], "%Y-%m-%d") if days else None
        n = (datetime.strptime(days[-1], "%Y-%m-%d") - d0).days if d0 else -1
        keys = [(d0 + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(n + 1)] if d0 else []
        of = lambda x: x["order_time"][:10]  # noqa: E731
        unit = "day"
    acc = {k: {"key": k, "sales": 0.0, "commission": 0.0, "orders": set(), "qty": 0, "new": set()}
           for k in keys}
    for x in cnt:
        a = acc[of(x)]
        a["sales"] += x["sales"]
        a["commission"] += x["commission"]
        a["orders"].add(x["order_id"])
        a["qty"] += x["qty"]
        if x["buyer"] == "new":
            a["new"].add(x["order_id"])
    points = [{"key": k, "sales": round(a["sales"]), "commission": round(a["commission"]),
               "orders": len(a["orders"]), "items_sold": a["qty"], "new_buyers": len(a["new"])}
              for k, a in acc.items()]
    heat = None
    if unit == "day":
        cells: dict[tuple[str, int], set[str]] = {}
        for x in cnt:
            cells.setdefault((x["order_time"][:10], int(x["order_time"][11:13])),
                             set()).add(x["order_id"])
        heat = [{"day": d, "hour": h, "orders": len(o)} for (d, h), o in sorted(cells.items())]
    return {"unit": unit, "points": points}, heat


def _minutes(ln: dict[str, Any]) -> float | None:
    if not ln["click_time"]:
        return None
    try:
        a = datetime.strptime(ln["click_time"], _TIME)
        b = datetime.strptime(ln["order_time"], _TIME)
    except ValueError:
        return None
    return max(0.0, (b - a).total_seconds() / 60)


def _delay(cnt: list[dict[str, Any]]) -> list[dict[str, Any]]:
    counts = {name: 0 for name, _ in _DELAY} | {"more": 0}
    seen: set[str] = set()
    for x in cnt:
        if x["order_id"] in seen:
            continue
        m = _minutes(x)
        if m is None:
            continue
        seen.add(x["order_id"])
        counts[next((n for n, lim in _DELAY if m <= lim), "more")] += 1
    return [{"bucket": k, "orders": v} for k, v in counts.items()]


def _l2(lines: list[dict[str, Any]]) -> str:
    """The item's L2 category: the one on the line with the most sales, else the first non-empty."""
    best = max(lines, key=lambda x: x["sales"])
    return best["l2"] or next((x["l2"] for x in lines if x["l2"]), "")


def _by(lines: list[dict[str, Any]], key: str) -> dict[str, list[dict[str, Any]]]:
    """Group once, keeping first-seen order."""
    out: dict[str, list[dict[str, Any]]] = {}
    for x in lines:
        out.setdefault(x[key], []).append(x)
    return out


def _products(lines: list[dict[str, Any]], cnt: list[dict[str, Any]],
              match: dict[str, dict] | None) -> list[dict[str, Any]]:
    out = []
    by_all = _by(lines, "item_id")
    by_cnt = _by(cnt, "item_id")
    for iid, al in by_all.items():
        cl = by_cnt.get(iid, [])
        rated = cl or al
        by_pct: dict[float, float] = {}
        for x in rated:
            by_pct[_pct(x)] = by_pct.get(_pct(x), 0) + x["sales"]
        pct = max(by_pct, key=lambda p: (by_pct[p], p))
        sales = sum(x["sales"] for x in cl)
        com = sum(x["commission"] for x in cl)
        out.append({
            "item_id": iid, "shop_id": al[0]["shop_id"], "name": al[0]["item_name"],
            "store": al[0]["shop_name"], "l2": _l2(rated),
            "pct": pct, "pct_lo": min(by_pct), "pct_hi": max(by_pct),
            "sold": sum(x["qty"] for x in cl), "sales": round(sales), "commission": round(com),
            "rate": _pc(com, sales),
            "cancelled": len({x["order_id"] for x in al if x["status"] == "cancelled"}),
            "app": match.get(iid) if match else None,
        })
    out.sort(key=lambda p: (-p["commission"], -p["sales"], p["item_id"]))
    return out


def _stores(lines: list[dict[str, Any]], cnt: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    by_cnt = _by(cnt, "shop_id")
    for sid, al in _by(lines, "shop_id").items():
        cl = by_cnt.get(sid, [])
        sales = sum(x["sales"] for x in cl)
        com = sum(x["commission"] for x in cl)
        out.append({
            "shop_id": sid, "name": al[0]["shop_name"], "type": al[0]["shop_type"],
            "products": len({x["item_id"] for x in al}), "sold": sum(x["qty"] for x in cl),
            "sales": round(sales), "commission": round(com), "rate": _pc(com, sales),
            "cancelled": len({x["order_id"] for x in al if x["status"] == "cancelled"}),
        })
    out.sort(key=lambda s: (-s["commission"], -s["sales"], s["shop_id"]))
    return out


def _group(cnt: list[dict[str, Any]], key: Any, name: str) -> list[dict[str, Any]]:
    acc: dict[str, list[float]] = {}
    for x in cnt:
        a = acc.setdefault(key(x), [0.0, 0.0])
        a[0] += x["sales"]
        a[1] += x["commission"]
    rows = [{name: k, "sales": round(v[0]), "commission": round(v[1])} for k, v in acc.items()]
    rows.sort(key=lambda r: (-r["commission"], -r["sales"], r[name]))
    return rows


def summarize(lines: list[dict[str, Any]], f: Filters, match: dict[str, dict] | None,
              prev_lines: list[dict[str, Any]] | None, covered_prev: bool,
              unit: str | None = None) -> dict[str, Any]:
    fl = [x for x in lines if _keep(x, f, match)]
    cnt = _counted(fl, f)
    series, heat = _series(cnt, unit)
    groups: dict[float, dict[str, Any]] = {}
    for x in cnt:
        g = groups.setdefault(_pct(x), {"pct": _pct(x), "sales": 0.0, "commission": 0.0,
                                        "items": set(), "stores": set()})
        g["sales"] += x["sales"]
        g["commission"] += x["commission"]
        g["items"].add(x["item_id"])
        g["stores"].add(x["shop_id"])
    # every filter but the channel one, so each chip shows the count it would have if picked
    nf = replace(f, channel=None)
    fl_ch = [x for x in lines if _keep(x, nf, match)]
    cnt_ch = _counted(fl_ch, nf)
    chans = []
    for ch in CHANNELS:
        cl = [x for x in cnt_ch if channel_of(x["platform"]) == ch]
        chans.append({
            "channel": ch,
            "raw": sorted({x["platform"] for x in fl_ch if channel_of(x["platform"]) == ch}),
            "sales": round(sum(x["sales"] for x in cl)),
            "commission": round(sum(x["commission"] for x in cl)),
            "orders": len({x["order_id"] for x in cl}),
            "items_sold": sum(x["qty"] for x in cl),
            "new_buyers": len({x["order_id"] for x in cl if x["buyer"] == "new"}),
        })
    stores = {x["shop_id"]: x["shop_name"] for x in lines}
    l2s: dict[str, set[str]] = {}
    for x in lines:
        if x["l1"]:
            kids = l2s.setdefault(x["l1"], set())
            if x["l2"]:
                kids.add(x["l2"])
    prev = None
    if covered_prev:
        prev = _tiles([x for x in prev_lines or [] if _keep(x, f, match)], f, match)
    return {
        "tiles": _tiles(fl, f, match),
        "prev": prev,
        "series": series,
        "heatmap": heat,
        "pct_groups": [{"pct": g["pct"], "sales": round(g["sales"]),
                        "commission": round(g["commission"]), "items": len(g["items"]),
                        "stores": len(g["stores"])} for _, g in sorted(groups.items())],
        "channels": chans,
        "split": {"shopee": round(sum(x["com_shopee"] for x in cnt)),
                  "xtra": round(sum(x["com_xtra"] for x in cnt))},
        "stores": _stores(fl, cnt),
        "categories": _group(cnt, (lambda x: x["l2"]) if f.l1 else (lambda x: x["l1"]), "name"),
        "offers": _group(cnt, lambda x: x["offer"], "offer"),
        "delay": _delay(cnt),
        "products": _products(fl, cnt, match),
        "filters": {
            "stores": [{"shop_id": k, "name": v} for k, v in stores.items()],
            "l1": sorted({x["l1"] for x in lines if x["l1"]}),
            "l2": {c: sorted(v) for c, v in sorted(l2s.items())},
            "offers": sorted({x["offer"] for x in lines if x["offer"]}),
        },
    }


# ---- matching against saved products and videos ----------------------------------------------

def match_for(item_ids: set[str], account_ids: set[str]) -> dict[str, dict[str, Any]]:
    """Per Shopee item id: the saved product it links to, its done videos on these accounts, how
    many of those are posted, and the helper's last commission %. Items with no saved link are
    left out. When two products link one item, the lowest product id wins."""
    if not item_ids:
        return {}
    out: dict[str, dict[str, Any]] = {}
    ids = sorted(item_ids)
    acc = sorted(account_ids)
    with db.conn() as c:
        for i in range(0, len(ids), 500):
            chunk = ids[i:i + 500]
            marks = ",".join("?" * len(chunk))
            rows = c.execute(
                "SELECT l.item_id, p.id AS product_id, p.name, "
                "json_extract(s.data, '$.commission_pct') AS helper_pct "
                "FROM product_links l JOIN products p ON p.id = l.product_id "
                f"LEFT JOIN link_stats s ON s.item_id = l.item_id WHERE l.item_id IN ({marks}) "
                "ORDER BY p.id", chunk).fetchall()
            for r in rows:
                if r["item_id"] in out:
                    continue
                out[r["item_id"]] = {"product_id": r["product_id"], "name": r["name"],
                                     "videos": 0, "posted": 0, "helper_pct": r["helper_pct"]}
        pids = sorted({m["product_id"] for m in out.values()})
        by_pid: dict[str, tuple[int, int]] = {}
        if pids and acc:
            pm = ",".join("?" * len(pids))
            am = ",".join("?" * len(acc))
            for r in c.execute(
                    "SELECT j.product_id, COUNT(*) AS n, "
                    "SUM(EXISTS(SELECT 1 FROM posts x WHERE x.job_id = j.id)) AS posted "
                    f"FROM jobs j WHERE j.status = 'done' AND j.product_id IN ({pm}) "
                    f"AND j.account_id IN ({am}) GROUP BY j.product_id", [*pids, *acc]):
                by_pid[r["product_id"]] = (r["n"], r["posted"] or 0)
    for m in out.values():
        m["videos"], m["posted"] = by_pid.get(m["product_id"], (0, 0))
    return out
