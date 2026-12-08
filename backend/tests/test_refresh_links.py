"""Update data: the Chrome helper reads a product's Shopee pages again and posts their numbers."""

from contextlib import closing

import pytest
from afstore import products as store
from fastapi.testclient import TestClient

from app import db, main, offers, shopee_ext, worker


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    for d in (shopee_ext._refresh, shopee_ext._fails, shopee_ext._leased):
        d.clear()
    offers._rows.clear()
    # every product has its name and photo
    monkeypatch.setattr(shopee_ext, "_incomplete", lambda: [])
    with closing(store.connect(tmp_path / "dashboard.sqlite3")) as c:
        p = store.save_product(c, {"name": "Rider Vest"})
        store.add_link(c, p["id"], "https://s.shopee.co.id/a", item_id="111", shop_id="9")
        store.add_link(c, p["id"], "https://s.shopee.co.id/noids")
        store.add_link(c, p["id"], "https://vt.tiktok.com/x/")
    monkeypatch.setattr(worker, "run_engine_sync",
                        lambda args, timeout=0: {"id": "P0001", "name": "Rider Vest"})
    return TestClient(main.app)


def link_of(api, iid):
    return next(lk for p in api.get("/api/products").json() for lk in p["links"]
                if lk["item_id"] == iid)


def test_update_data_queues_the_page_and_saves_its_numbers(api):
    r = api.post("/api/products/P0001/refresh-links", json={})
    assert r.json() == {"queued": 1, "no_ids": 1}
    # kept in the page form
    assert link_of(api, "111")["url"] == "https://shopee.co.id/product/9/111"
    nxt = api.get("/api/shopee/pending").json()
    assert nxt["item"] == {"item_id": "111", "shop_id": "9", "refresh": True,
                           "page": "https://shopee.co.id/product/9/111"}
    assert nxt["offers"] == []  # its commission comes after its product page
    again = api.get("/api/shopee/pending").json()
    assert (again["item"], again["offers"]) == (None, [])  # leased, not handed out twice

    r = api.post("/api/shopee/product", json={
        "item_id": "111", "shop_id": "9", "title": "Rider Vest",
        "stats": {"sold_month": 28731, "price": 41000, "junk": 1}})
    assert r.status_code == 200, r.text
    st = link_of(api, "111")["stats"]
    assert st["sold_month"] == 28731 and st["price"] == 41000 and "junk" not in st
    assert shopee_ext._refresh == {}
    nxt = api.get("/api/shopee/pending").json()  # the page is read: now its offer
    assert (nxt["item"], nxt["offers"]) == (None, ["111"])


def test_update_data_for_one_link_and_unknown_product(api):
    lid = link_of(api, "111")["id"]
    assert api.post("/api/products/P0001/refresh-links", json={"link_ids": ["L9999"]}).json() == {
        "queued": 0, "no_ids": 0}
    assert api.post("/api/products/P0001/refresh-links", json={"link_ids": [lid]}).json() == {
        "queued": 1, "no_ids": 0}
    assert api.post("/api/products/P9999/refresh-links", json={}).status_code == 404


def test_update_data_reads_missing_ids_from_a_full_address(api, tmp_path):
    with closing(store.connect(tmp_path / "dashboard.sqlite3")) as c:
        store.add_link(c, "P0001", "https://shopee.co.id/Parfum-i.676595853.28863593119?x=1",
                       item_id="28863593119")
    assert api.post("/api/products/P0001/refresh-links", json={}).json() == {
        "queued": 2, "no_ids": 1}
    assert shopee_ext._refresh["28863593119"]["shop_id"] == "676595853"


def test_a_read_product_page_keeps_the_item_title_for_the_link(api):
    r = api.post("/api/shopee/product", json={
        "item_id": "111", "shop_id": "9", "title": "Rompi Rider Vest Original"})
    assert r.status_code == 200, r.text
    assert link_of(api, "111")["item_title"] == "Rompi Rider Vest Original"


def test_each_product_page_comes_before_its_offer_and_the_next_page(api, tmp_path):
    with closing(store.connect(tmp_path / "dashboard.sqlite3")) as c:
        store.add_link(c, "P0001", "https://shopee.co.id/product/9/222", item_id="222", shop_id="9")
    api.post("/api/products/P0001/refresh-links", json={})
    order = []
    for _ in range(6):
        nxt = api.get("/api/shopee/pending").json()
        if nxt["item"]:
            iid = nxt["item"]["item_id"]
            order.append(f"page {iid}")
            api.post("/api/shopee/product", json={"item_id": iid, "shop_id": "9", "title": "x"})
        for iid in nxt["offers"]:
            order.append(f"offer {iid}")
            api.post("/api/shopee/offer", json={"item_id": iid, "stats": {"creators": 1}})
    assert order == ["page 111", "offer 111", "page 222", "offer 222"]


def test_an_offer_whose_page_failed_or_is_not_queued_is_not_held(api, tmp_path):
    with closing(store.connect(tmp_path / "dashboard.sqlite3")) as c:
        store.add_link(c, "P0001", "https://shopee.co.id/product/9/333", item_id="333", shop_id="9")
    offers.request(["P0001"])  # offers only: no product page waits for 111 or 333
    assert sorted(api.get("/api/shopee/pending").json()["offers"]) == ["111", "333"]
    offers._rows.clear()
    api.post("/api/products/P0001/refresh-links", json={})
    first = api.get("/api/shopee/pending").json()["item"]["item_id"]
    api.post("/api/shopee/fail", json={"item_id": first, "reason": "no data"})
    assert first in api.get("/api/shopee/pending").json()["offers"]  # its page failed: no wait


def test_the_read_notification_carries_what_was_read(api):
    import json

    api.post("/api/shopee/product", json={
        "item_id": "111", "shop_id": "9", "title": "Rompi Rider Vest XL",
        "stats": {"price": 41000, "sold_month": 28731, "sold_total": 780701, "rating": 4.9,
                  "likes": 5}})
    with db.conn() as c:
        kind, params, link = c.execute(
            "SELECT kind, params, link FROM events ORDER BY id DESC LIMIT 1").fetchone()
    p = json.loads(params)
    assert kind == "product_read" and link == "/products/P0001"
    assert (p["name"], p["title"], p["item_id"]) == ("Rider Vest", "Rompi Rider Vest XL", "111")
    assert p["stats"] == {"price": 41000, "sold_month": 28731, "sold_total": 780701, "rating": 4.9}
