"""Komisi routes: sources, upload, summary with product matching (owner only)."""

import time
from contextlib import closing
from pathlib import Path

import pytest
from afstore import products as store
from fastapi.testclient import TestClient

from app import accounts, commission, db, users
from app.main import app
from tests.test_commission_store import SAMPLE

pytestmark = pytest.mark.usefixtures("media")


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    commission._peeks.clear()
    return tmp_path


@pytest.fixture
def api(media):
    return TestClient(app)


def up(api, target, data=SAMPLE, name="report.csv"):
    return api.post("/api/commission/upload", data={"target": target},
                    files={"file": (name, data, "text/csv")})


def seed_product(media, account_id):
    with closing(store.connect(Path(media) / "dashboard.sqlite3")) as c:
        p = store.save_product(c, {"name": "Item One"})
        store.add_link(c, p["id"], "https://s.shopee.co.id/a", item_id="I1", shop_id="S1")
    db.insert_job(id="j1", video="x.mp4", status="done", product_id=p["id"],
                  account_id=account_id)
    return p["id"]


def test_upload_to_account_then_summary_matches_products(api, media):
    aid = accounts.create_account("Akun 1", "akun1")["id"]
    pid = seed_product(media, aid)
    r = up(api, f"account:{aid}")
    assert r.status_code == 200 and r.json()["new"] == 8 and r.json()["lines"] == 8
    sid = r.json()["source"]
    s = api.get("/api/commission/summary", params={"source": sid}).json()
    assert s["source"]["matched"] is True and s["source"]["account_id"] == aid
    i1 = next(p for p in s["products"] if p["item_id"] == "I1")
    assert i1["app"]["videos"] == 1 and i1["app"]["product_id"] == pid
    assert i1["app"]["posted"] == 0
    allsum = api.get("/api/commission/summary", params={"source": "all"}).json()
    assert allsum["source"]["matched"] is True
    assert next(p for p in allsum["products"] if p["item_id"] == "I1")["app"]["videos"] == 1


def test_reupload_is_idempotent(api, media):
    aid = accounts.create_account("Akun 1", "akun1")["id"]
    first = up(api, f"account:{aid}").json()
    t1 = api.get("/api/commission/summary", params={"source": first["source"]}).json()["tiles"]
    again = up(api, f"source:{first['source']}").json()
    assert (again["new"], again["same"]) == (0, 8)
    t2 = api.get("/api/commission/summary", params={"source": first["source"]}).json()["tiles"]
    assert t1 == t2


def test_peek_is_not_saved(api):
    r = up(api, "peek")
    assert r.status_code == 200 and r.json()["source"] == "peek"
    assert api.get("/api/commission/sources").json() == []
    s = api.get("/api/commission/summary", params={"source": "peek"}).json()
    assert s["source"]["matched"] is False
    assert s["products"] and all(p["app"] is None for p in s["products"])


def test_missing_peek_is_404_with_code(api):
    r = api.get("/api/commission/summary", params={"source": "peek"})
    assert r.status_code == 404 and r.json()["code"] == "commission_peek_gone"


def test_other_source_is_not_matched_and_mine_is_ignored(api):
    sid = up(api, "new:Akun Live").json()["source"]
    plain = api.get("/api/commission/summary", params={"source": sid}).json()
    mine = api.get("/api/commission/summary", params={"source": sid, "mine": 1}).json()
    assert plain["source"]["matched"] is False
    assert mine["tiles"] == plain["tiles"] and len(mine["products"]) == len(plain["products"])


def test_bad_csv_is_400_with_code(api):
    r = up(api, "new:Salah", data=b"a,b\n1,2\n")
    assert r.status_code == 400 and r.json()["code"] == "commission_csv_bad"
    assert api.get("/api/commission/sources").json() == []
    r = up(api, "peek", name="report.txt")
    assert r.status_code == 400 and r.json()["code"] == "unsupported_file"


def test_unknown_account_and_source(api):
    r = up(api, "account:A9999")
    assert r.status_code == 404 and r.json()["code"] == "account_not_found"
    r = up(api, "source:CS9999")
    assert r.status_code == 404 and r.json()["code"] == "source_not_found"


def test_source_crud(api):
    sid = api.post("/api/commission/sources", json={"name": "Akun Live"}).json()["id"]
    assert api.post("/api/commission/sources", json={"name": "akun live"}).status_code == 400
    renamed = api.patch(f"/api/commission/sources/{sid}", json={"name": "Lain"})
    assert renamed.json()["name"] == "Lain"
    assert api.delete(f"/api/commission/sources/{sid}").json() == {"deleted": sid}
    assert api.delete(f"/api/commission/sources/{sid}").status_code == 404


def test_empty_range_summarizes_without_error(api):
    sid = up(api, "new:Akun Live").json()["source"]
    r = api.get("/api/commission/summary",
                params={"source": sid, "since": 86400 * 3, "until": 86400 * 4})
    assert r.status_code == 200 and r.json()["products"] == []
    assert r.json()["prev"] is None


def _midnight(day: str) -> int:
    return int(time.mktime(time.strptime(day + " 00:00:00", "%Y-%m-%d %H:%M:%S")))


def test_web_style_exclusive_until_compares_with_previous_day(api):
    sid = up(api, "new:Akun Live").json()["source"]
    since = _midnight("2026-12-12")
    s = api.get("/api/commission/summary",
                params={"source": sid, "since": since, "until": since + 86400}).json()
    assert s["prev"] is not None and s["prev"]["orders"] == 1  # O7 on 12-11
    assert s["range"]["until"] == "2026-12-12 23:59:59"


def test_order_at_next_midnight_is_outside_the_range(api):
    assert SAMPLE.count(b"2026-12-11 23:59:00") == 1
    data = SAMPLE.replace(b"2026-12-11 23:59:00", b"2026-12-13 00:00:00")
    sid = up(api, "new:Akun Live", data=data).json()["source"]
    since = _midnight("2026-12-12")
    s = api.get("/api/commission/summary",
                params={"source": sid, "since": since, "until": since + 86400}).json()
    assert s["series"]["unit"] == "hour"
    assert s["tiles"]["orders"] == 4


def test_unit_day_keeps_the_date_of_a_single_order_day(api):
    sid = up(api, "new:Akun Live").json()["source"]
    since = _midnight("2026-12-12")
    q = {"source": sid, "since": since, "until": since + 86400}
    assert api.get("/api/commission/summary", params=q).json()["series"]["unit"] == "hour"
    s = api.get("/api/commission/summary", params={**q, "unit": "day"}).json()
    assert s["series"]["unit"] == "day"
    assert [p["key"] for p in s["series"]["points"]] == ["2026-12-12"]
    assert s["series"]["points"][0]["orders"] == s["tiles"]["orders"]
    other = {**q, "since": 86400 * 3, "until": 86400 * 4, "unit": "day"}
    none = api.get("/api/commission/summary", params=other).json()
    assert none["series"] == {"unit": "day", "points": []}


@pytest.mark.real_auth
def test_members_cannot_use_commission(media):
    users.create_user("admin1", "rahasia123", "admin")
    c = TestClient(app)
    assert c.post("/api/login", json={"username": "admin1", "password": "rahasia123"}
                  ).status_code == 200
    assert c.get("/api/commission/sources").status_code == 403


def test_summary_takes_float_pct_filters_and_422_on_junk(api):
    sid = up(api, "new:Akun Pct").json()["source"]
    ok = api.get("/api/commission/summary",
                 params={"source": sid, "pct_min": 0.01, "pct_lt": 10.5, "pct_max": 18.5})
    assert ok.status_code == 200
    for k in ("pct_min", "pct_max", "pct_lt"):
        assert api.get("/api/commission/summary",
                       params={"source": sid, k: "abc"}).status_code == 422
