"""Adding, moving and removing a product's Shopee and TikTok links."""

from contextlib import closing

import pytest
from afstore import products as store
from fastapi.testclient import TestClient

from app import db, main, products, worker


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    with closing(store.connect(tmp_path / "dashboard.sqlite3")) as c:
        p1 = store.save_product(c, {"name": "Rider Vest"})
        store.add_link(c, p1["id"], "https://s.shopee.co.id/a", item_id="111", shop_id="9")
        store.save_product(c, {"name": "Sunsilk Pouch"})
    calls: list[list[str]] = []

    def engine(args, timeout=0):
        calls.append(args)
        assert args[0] == "product"
        item = {"https://s.shopee.co.id/a": "111"}.get(args[1], "222")
        pid = args[args.index("--to") + 1]
        with closing(store.connect(tmp_path / "dashboard.sqlite3")) as c:
            held = store.link_for_item(c, item)
            if held and held["product_id"] != pid:
                raise RuntimeError("Traceback (most recent call last):\n"
                                   "this link is already on Rider Vest (P0001)")
            store.add_link(c, pid, args[1], item_id=item)
            return store.get_product(c, pid)

    monkeypatch.setattr(worker, "run_engine_sync", engine)
    client = TestClient(main.app)
    client.calls = calls  # type: ignore[attr-defined]
    return client


def _p(api, pid):
    return next(p for p in api.get("/api/products").json() if p["id"] == pid)


def test_add_tiktok_link_with_seller(api):
    r = api.post("/api/products/P0001/links",
                 json={"url": "https://vt.tiktok.com/ZS1/", "seller": "OMG"})
    assert r.status_code == 200, r.text
    assert [(lk["platform"], lk["seller"]) for lk in r.json()["links"]][-1] == ("tiktok", "OMG")
    assert api.calls == []  # TikTok pages are not read


def test_add_shopee_link_goes_through_the_engine(api):
    r = api.post("/api/products/P0001/links", json={"url": "https://s.shopee.co.id/b"})
    assert r.status_code == 200, r.text
    assert api.calls[-1] == ["product", "https://s.shopee.co.id/b", "--to", "P0001"]
    assert [lk["item_id"] for lk in r.json()["links"]] == ["111", "222"]


def test_link_already_on_another_product_is_refused(api):  # Review Focus 3
    r = api.post("/api/products/P0002/links", json={"url": "https://s.shopee.co.id/a"})
    assert r.status_code == 409
    assert r.json()["detail"] == "this link is already on Rider Vest (P0001)"
    assert len(_p(api, "P0001")["links"]) == 1 and _p(api, "P0002")["links"] == []


def test_other_hosts_and_unknown_products_are_refused(api):
    r = api.post("/api/products/P0001/links", json={"url": "https://example.com/x"})
    assert r.status_code == 400 and r.json()["detail"] == "paste a Shopee or TikTok link"
    r = api.post("/api/products/P0099/links", json={"url": "https://vt.tiktok.com/x/"})
    assert r.status_code == 404


def test_move_link(api):
    r = api.post("/api/links/L0001/move", json={"product_id": "P0002"})
    assert r.status_code == 200 and r.json()["id"] == "P0002"
    assert _p(api, "P0001")["links"] == [] and _p(api, "P0002")["links"][0]["id"] == "L0001"
    r = api.post("/api/links/L0001/move", json={"product_id": "P0002"})
    assert r.status_code == 400 and r.json()["detail"] == "the link is already on that product"
    assert api.post("/api/links/L0099/move", json={"product_id": "P0002"}).status_code == 404
    assert api.post("/api/links/L0001/move", json={"product_id": "P0099"}).status_code == 404


def test_edit_and_remove_link(api):
    r = api.patch("/api/links/L0001", json={"seller": "Rider Official", "active": False})
    assert r.status_code == 200 and (r.json()["seller"], r.json()["active"]) == (
        "Rider Official", False)
    assert api.delete("/api/links/L0001").json() == {"deleted": "L0001"}
    assert _p(api, "P0001")["links"] == []


def test_products_list_carries_links_and_search_finds_item_ids(api):
    assert _p(api, "P0001")["links"][0]["item_id"] == "111"
    assert [h["id"] for h in api.get("/api/products/search", params={"q": "111"}).json()] == [
        "P0001"]
    assert products.get("111")["id"] == "P0001"


def test_search_hit_carries_the_link_photo_and_link_count(api, tmp_path):
    with closing(store.connect(tmp_path / "dashboard.sqlite3")) as c:
        store.save_item_image(c, "111", "id-11134207-abcdefgh")
        c.commit()
    [hit] = api.get("/api/products/search", params={"q": "rider"}).json()
    assert (hit["image"], hit["links"]) == (
        "https://down-id.img.susercontent.com/file/id-11134207-abcdefgh", 1)
    [bare] = api.get("/api/products/search", params={"q": "sunsilk"}).json()
    assert (bare["image"], bare["links"]) == (None, 0)
