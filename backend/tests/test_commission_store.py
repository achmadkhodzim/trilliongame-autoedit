from pathlib import Path

import pytest

from app import accounts, commission, db

SAMPLE = (Path(__file__).parent / "fixtures" / "commission_sample.csv").read_bytes()


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    commission._peeks.clear()
    return tmp_path


def lines():
    return commission.parse_report(SAMPLE)


def test_save_then_resave_counts_new_updated_same(media):
    sid = commission.create_source("Akun Live")["id"]
    assert commission.save_lines(sid, lines(), 100.0) == {"new": 8, "updated": 0, "same": 0}
    o4 = b"Belum Dibayar,AFFO4"
    assert SAMPLE.count(o4) == 1
    changed = commission.parse_report(SAMPLE.replace(o4, b"Dibatalkan,AFFO4"))
    assert commission.save_lines(sid, changed, 200.0) == {"new": 0, "updated": 1, "same": 7}
    got = commission.load_lines(sid, None, None)
    assert len(got) == 8
    assert next(ln for ln in got if ln["order_id"] == "O4")["status"] == "cancelled"
    assert commission.save_lines(sid, changed, 300.0) == {"new": 0, "updated": 0, "same": 8}
    (src,) = commission.list_sources()
    assert src["lines"] == 8 and src["updated"] == 200.0


def test_lines_of_two_sources_never_mix(media):
    acc = accounts.create_account("Akun 1", "akun1")
    a = commission.source_for_account(acc["id"])["id"]
    b = commission.create_source("Akun Live")["id"]
    commission.save_lines(a, lines(), 1.0)
    commission.save_lines(b, lines(), 1.0)
    assert len(commission.load_lines(a, None, None)) == 8
    assert len(commission.load_lines(b, None, None)) == 8
    everyone = commission.load_lines("all", None, None)
    assert len(everyone) == 8 and {ln["account_id"] for ln in everyone} == {acc["id"]}


def test_load_lines_by_time(media):
    sid = commission.create_source("X")["id"]
    commission.save_lines(sid, lines(), 1.0)
    got = commission.load_lines(sid, "2026-12-12 00:00:00", "2026-12-12 23:59:59")
    assert len(got) == 7 and "O7" not in {ln["order_id"] for ln in got}


def test_source_for_account_is_stable(media):
    acc = accounts.create_account("Akun 1", "akun1")
    one = commission.source_for_account(acc["id"])
    assert commission.source_for_account(acc["id"])["id"] == one["id"]
    assert one["name"] == "Akun 1" and one["account_id"] == acc["id"]
    assert commission.list_sources()[0]["account_name"] == "Akun 1"


def test_source_errors_and_order(media):
    acc = accounts.create_account("Zed", "zed")
    commission.create_source("B")
    commission.create_source("A")
    commission.source_for_account(acc["id"])
    assert [s["name"] for s in commission.list_sources()] == ["Zed", "A", "B"]
    with pytest.raises(ValueError) as e:
        commission.create_source("a")
    assert e.value.code == "source_name_taken" and e.value.params == {"name": "a"}
    with pytest.raises(LookupError) as e2:
        commission.rename_source("CS9999", "Q")
    assert e2.value.code == "source_not_found"
    assert commission.create_source("C")["id"].startswith("CS")


def test_delete_source_removes_its_lines(media):
    sid = commission.create_source("Akun Live")["id"]
    commission.save_lines(sid, lines(), 1.0)
    commission.delete_source(sid)
    assert commission.list_sources() == []
    assert commission.load_lines(sid, None, None) == []
    with db.conn() as c:
        assert c.execute("SELECT COUNT(*) FROM commission_lines").fetchone()[0] == 0


def test_peek_expires(media):
    commission.set_peek("U1", "f.csv", lines(), now=1000)
    got = commission.get_peek("U1", 1000 + 7199)
    assert got is not None and got[0] == "f.csv" and len(got[1]) == 8
    assert commission.get_peek("U1", 1000 + 7201) is None
    assert commission.get_peek("U2", 1000) is None


def test_load_lines_since_inclusive_until_exclusive_and_no_raw(media):
    sid = commission.create_source("X")["id"]
    commission.save_lines(sid, lines(), 1.0)
    got = commission.load_lines(sid, "2026-12-12 00:04:19", "2026-12-12 00:10:00", raw=False)
    assert [ln["order_id"] for ln in got] == ["O1", "O1"] and "raw" not in got[0]
    assert commission.source_span(sid) == ("2026-12-11 23:59:00", "2026-12-12 20:00:00")
