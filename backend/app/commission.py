"""Shopee affiliate commission report (CSV): parse it into line dicts."""

from __future__ import annotations

import csv
import io
from typing import Any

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
