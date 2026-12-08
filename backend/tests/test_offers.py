"""The dashboard's "Baca komisi": a list of saved links for the Chrome helper's offer queue."""

import time
from contextlib import closing

import pytest
from afstore import products as store
from fastapi.testclient import TestClient

from app import db, main, offers, shopee_ext


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    offers._rows.clear()
    for d in (shopee_ext._refresh, shopee_ext._fails, shopee_ext._leased):
        d.clear()
    with closing(store.connect(tmp_path / "dashboard.sqlite3")) as c:
        a = store.save_product(c, {"name": "Rider Vest"})
        store.add_link(c, a["id"], "https://s.shopee.co.id/a", item_id="111", shop_id="9")
        store.add_link(c, a["id"], "https://www.tiktok.com/view/product/5")
        b = store.save_product(c, {"name": "Sunsilk Pouch"})
        store.add_link(c, b["id"], "https://s.shopee.co.id/b", item_id="222", shop_id="9")
        store.save_item_stats(c, "222", {"commission": 5000, "commission_pct": 10,
                                         "sold_month": 70}, at=1.0)
        n = store.save_product(c, {"name": "No offer"})
        store.add_link(c, n["id"], "https://s.shopee.co.id/c", item_id="333", shop_id="9")
        store.save_item_stats(c, "333", {"no_offer": True}, at=1.0)
        store.save_product(c, {"name": "Pasted name only"})
    client = TestClient(main.app)
    client.ids = {"a": a["id"], "b": b["id"]}  # type: ignore[attr-defined]
    return client


def stats_of(api, iid):
    for p in api.get("/api/products").json():
        for lk in p["links"]:
            if lk["item_id"] == iid:
                return lk["stats"] or {}
    raise AssertionError(iid)


def pages_read():
    """Update data queues each link's product page too; an item's offer is handed out once its
    page is read (or failed). These tests are about the offers, so the pages count as read."""
    shopee_ext._refresh.clear()


def test_an_offer_waits_for_its_product_page(api):
    api.post("/api/shopee/offers", json={})
    assert api.get("/api/shopee/pending").json()["offers"] == []  # page 111 first
    pages_read()
    assert api.get("/api/shopee/pending").json()["offers"] == ["111"]


def test_asks_only_links_never_read(api):
    r = api.post("/api/shopee/offers", json={}).json()
    assert r["added"] == 1 and r["waiting"] == 1
    pages_read()
    assert api.get("/api/shopee/pending").json()["offers"] == ["111"]
    assert api.get("/api/shopee/pending").json()["offers"] == []  # handed out once


def test_picked_products_are_read_again(api):
    r = api.post("/api/shopee/offers", json={"product_ids": [api.ids["a"], api.ids["b"]]}).json()
    assert r["added"] == 2
    pages_read()
    assert sorted(api.get("/api/shopee/pending").json()["offers"]) == ["111", "222"]


def test_asking_twice_does_not_double(api):
    api.post("/api/shopee/offers", json={})
    assert api.post("/api/shopee/offers", json={}).json()["added"] == 0


def test_result_merges_into_the_numbers(api):
    api.post("/api/shopee/offers", json={"product_ids": [api.ids["b"]]})
    api.get("/api/shopee/pending")
    r = api.post("/api/shopee/offer", json={
        "item_id": "222", "seller": "Cilubaa", "captured_at": time.time(),
        "stats": {"creators": 409, "commission": 47464, "commission_pct": 17, "no_offer": False,
                  "sold_month": 1}}).json()
    assert r["done"] == 1 and r["sent"] == 0
    s = stats_of(api, "222")
    assert s["commission"] == 47464 and s["commission_pct"] == 17 and s["creators"] == 409
    assert s["sold_month"] == 70  # the offer page never touches sales numbers


def test_no_offer_and_failure(api):
    api.post("/api/shopee/offers", json={"product_ids": [api.ids["a"], api.ids["b"]]})
    api.get("/api/shopee/pending")
    api.post("/api/shopee/offer", json={"item_id": "222", "stats": {"no_offer": True}})
    r = api.post("/api/shopee/offer", json={"item_id": "111", "error": "no data in 45 s"}).json()
    assert r["no_offer"] == 1 and r["failed"] == 1
    assert "commission" not in stats_of(api, "222")
    assert stats_of(api, "111") == {}  # a failure writes nothing


def test_unanswered_items_are_handed_out_again(api, monkeypatch):
    api.post("/api/shopee/offers", json={})
    pages_read()
    assert api.get("/api/shopee/pending").json()["offers"] == ["111"]
    monkeypatch.setattr(offers, "LEASE", 0)
    assert api.get("/api/shopee/pending").json()["offers"] == ["111"]


def test_stop_keeps_them_from_coming_back(api, monkeypatch):
    api.post("/api/shopee/offers", json={"product_ids": [api.ids["a"], api.ids["b"]]})
    pages_read()
    api.get("/api/shopee/pending")
    r = api.post("/api/shopee/offers/stop", json={"item_ids": ["111"]}).json()
    assert r["stopped"] == 1 and r["sent"] == 1
    monkeypatch.setattr(offers, "LEASE", 0)
    assert api.get("/api/shopee/pending").json()["offers"] == ["222"]


def test_a_new_run_starts_a_fresh_count(api):
    api.post("/api/shopee/offers", json={})
    api.get("/api/shopee/pending")
    api.post("/api/shopee/offer", json={"item_id": "111", "stats": {"commission_pct": 5}})
    r = api.post("/api/shopee/offers", json={"product_ids": [api.ids["b"]]}).json()
    assert r["total"] == 1 and r["waiting"] == 1


def test_status_carries_the_progress(api):
    api.post("/api/shopee/offers", json={})
    assert api.get("/api/shopee/status").json()["offers"]["waiting"] == 1


def test_bad_item_id(api):
    assert api.post("/api/shopee/offer", json={"item_id": "x"}).status_code == 400


def test_update_data_also_queues_product_pages(api):
    r = api.post("/api/shopee/offers", json={}).json()
    # sales missing: 111 (nothing read) and 333 (only "no offer"); 222 has its sold numbers
    assert (r["added"], r["pages"], r["no_ids"]) == (1, 2, 0)
    assert sorted(shopee_ext._refresh) == ["111", "333"]
    assert api.get("/api/shopee/status").json()["pages"] == {"total": 2, "left": 2}
    r = api.post("/api/shopee/offers", json={"product_ids": [api.ids["b"]]}).json()
    assert r["pages"] == 1  # picked: read again even with numbers
    assert api.get("/api/shopee/status").json()["pages"] == {"total": 3, "left": 3}


def test_an_offer_read_unasked_is_kept_only_for_saved_items(api):
    stats = {"creators": 4, "commission": 900, "commission_pct": 9, "no_offer": False}
    r = api.post("/api/shopee/offer", json={"item_id": "111", "seller": "S",
                                            "captured_at": time.time(), "stats": stats})
    assert r.status_code == 200 and r.json()["total"] == 0  # not part of a dashboard run
    assert stats_of(api, "111")["commission"] == 900
    r = api.post("/api/shopee/offer", json={"item_id": "999", "stats": {"commission": 1}})
    assert r.status_code == 200  # not saved in the app: nothing to keep
    assert all(lk["item_id"] != "999" for p in api.get("/api/products").json() for lk in p["links"])
