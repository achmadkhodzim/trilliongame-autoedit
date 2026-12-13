from pathlib import Path

import pytest

from app import commission

SAMPLE = (Path(__file__).parent / "fixtures" / "commission_sample.csv").read_bytes()


def test_parses_every_row_with_typed_fields():
    lines = commission.parse_report(SAMPLE)
    assert len(lines) == 8
    o2 = next(ln for ln in lines if ln["order_id"] == "O2")
    assert o2["status"] == "pending" and o2["qty"] == 2 and o2["sales"] == 20000.0
    assert o2["pct_shopee"] == 7.0 and o2["pct_xtra"] == 11.0 and o2["commission"] == 3600.0
    assert o2["buyer"] == "new" and o2["shop_type"] == "Preferred"
    assert o2["l1"] == "Perawatan & Kecantikan"
    assert o2["raw"]["Nama Barange"] == o2["item_name"]


def test_status_mapping_keeps_raw():
    by = {ln["order_id"] + ln["item_id"]: ln for ln in commission.parse_report(SAMPLE)}
    assert by["O4I3"]["status"] == "unpaid" and by["O5I3"]["status"] == "cancelled"
    assert by["O6I4"]["status"] == "completed" and by["O6I4"]["status_raw"] == "Selesai"
    assert by["O5I3"]["refund"] == 9800.0 and by["O6I4"]["shop_type"] == "Mall"


def test_empty_click_time_is_none():
    o3 = next(ln for ln in commission.parse_report(SAMPLE) if ln["order_id"] == "O3")
    assert o3["click_time"] is None


def test_wrong_file_is_a_coded_error():
    with pytest.raises(commission.ReportError) as e:
        commission.parse_report(b"a,b\n1,2\n")
    assert e.value.code == "commission_csv_bad" and "ID Pemesanan" in e.value.params["missing"]


def test_empty_file_is_a_coded_error():
    with pytest.raises(commission.ReportError):
        commission.parse_report(b"")
