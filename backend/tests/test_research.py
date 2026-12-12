"""Saving Shopee research items (from the Chrome helper) onto products."""

import threading
import time
from contextlib import closing

import pytest
from afstore import products as store
from fastapi.testclient import TestClient

from app import db, main, research, worker


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    research._items.clear()
    research._jobs.clear()
    research._thread = None
    with closing(store.connect(tmp_path / "dashboard.sqlite3")) as c:
        p1 = store.save_product(c, {"name": "Rider Vest"})
        store.add_link(c, p1["id"], "https://s.shopee.co.id/a", item_id="111", shop_id="9")
        store.save_product(c, {"name": "Sunsilk Pouch"})
    calls: list[list[str]] = []

    def engine(args, timeout=0):
        calls.append(args)
        assert args[0] == "product-page"
        item, shop = args[1], args[args.index("--shop") + 1]
        if item == "666":
            raise RuntimeError("Traceback (most recent call last):\nValueError: no page")
        with closing(store.connect(tmp_path / "dashboard.sqlite3")) as c:
            p = store.save_product(c, {"name": args[args.index("--title") + 1]})
            store.add_link(c, p["id"], f"https://shopee.co.id/product/{shop}/{item}",
                           item_id=item, shop_id=shop)
            return store.get_product(c, p["id"])

    monkeypatch.setattr(worker, "run_engine_sync", engine)
    client = TestClient(main.app)
    client.calls = calls  # type: ignore[attr-defined]
    return client


def item(iid, **kw):
    return {"item_id": iid, "shop_id": "9", "name": "OMG Lip", "image": "abc",
            "seller": "Cilubaa",
            "stats": {"sold_month": 2000, "commission": 47464, "commission_pct": 17}, **kw}


def link_of(api, iid):
    for p in api.get("/api/products").json():
        for lk in p["links"]:
            if lk["item_id"] == iid:
                return lk
    raise AssertionError(iid)


def wait_until(fn, timeout=5.0):
    end = time.time() + timeout
    while time.time() < end:
        if fn():
            return
        time.sleep(0.05)
    raise AssertionError("timed out")


def test_known_lists_linked_items(api):
    assert api.post("/api/shopee/known", json={"item_ids": ["111", "999"]}).json() == {
        "111": {"product_id": "P0001", "product_name": "Rider Vest"}}


def test_save_updates_linked_item_stats_and_empty_seller(api):
    r = api.post("/api/shopee/save", json={"items": [item("111", target="new")]}).json()
    assert r["results"][0]["state"] == "updated"
    lk = link_of(api, "111")
    assert lk["seller"] == "Cilubaa" and lk["stats"]["commission"] == 47464


def test_save_keeps_the_item_photo_for_the_link(api):
    pic = "https://down-id.img.susercontent.com/file/id-11134207-abcdefgh"
    api.post("/api/shopee/save", json={"items": [item("111", image=pic + "_tn")]})
    assert link_of(api, "111")["image"] == pic
    api.post("/api/shopee/save", json={"items": [item("111", image="https://evil.example/x.jpg")]})
    assert link_of(api, "111")["image"] == pic  # only Shopee photos are kept


def test_save_keeps_typed_seller(api):
    api.patch(f"/api/links/{link_of(api, '111')['id']}", json={"seller": "Typed"})
    api.post("/api/shopee/save", json={"items": [item("111", target="new")]})
    assert link_of(api, "111")["seller"] == "Typed"


def test_save_to_existing_product_adds_link(api):
    r = api.post("/api/shopee/save",
                 json={"items": [item("222", target="existing", product_id="P0002")]}).json()
    assert r["results"][0] == {"item_id": "222", "state": "linked", "product_id": "P0002",
                               "error": None}
    lk = link_of(api, "222")
    assert lk["url"] == "https://shopee.co.id/product/9/222"
    assert lk["seller"] == "Cilubaa" and lk["stats"]["sold_month"] == 2000


def test_save_reports_item_on_other_product(api):
    r = api.post("/api/shopee/save", json={"items": [
        item("111", target="existing", product_id="P0002"),
        item("333", target="existing", product_id="P0002")]}).json()
    got = {x["item_id"]: (x["state"], x["product_id"]) for x in r["results"]}
    assert got == {"111": ("updated", "P0001"), "333": ("linked", "P0002")}


def test_save_unknown_or_missing_product_fails_that_item_only(api):
    r = api.post("/api/shopee/save", json={"items": [
        item("444", target="existing", product_id="P9999"),
        item("445", target="existing"),
        item("446", target="existing", product_id="P0002")]}).json()["results"]
    assert r[0]["state"] == "failed" and "P9999" in r[0]["error"]
    assert r[1]["state"] == "failed"
    assert r[2]["state"] == "linked"


def test_save_new_product_runs_in_background(api):
    r = api.post("/api/shopee/save", json={"items": [item("555", target="new")]}).json()
    assert r["results"][0]["state"] == "queued"
    wait_until(lambda: any(s["item_id"] == "555" and s["state"] == "added"
                           for s in api.get("/api/shopee/saves").json()))
    lk = link_of(api, "555")
    assert lk["seller"] == "Cilubaa" and lk["stats"]["sold_month"] == 2000
    assert ["product-page", "555", "--shop", "9", "--title", "OMG Lip", "--name", "OMG Lip",
            "--image", "abc"] in api.calls


def test_save_new_product_failure_is_one_line(api):
    api.post("/api/shopee/save", json={"items": [item("666", target="new")]})
    wait_until(lambda: any(s["item_id"] == "666" and s["state"] == "failed"
                           for s in api.get("/api/shopee/saves").json()))
    s = next(s for s in api.get("/api/shopee/saves").json() if s["item_id"] == "666")
    assert s["error"] == "no page"


def test_save_rejects_bad_item_id(api):
    assert api.post("/api/shopee/save", json={"items": [item("12ab", target="new")]}
                    ).status_code == 400
    assert api.post("/api/shopee/save", json={"items": [item("1234", shop_id="x", target="new")]}
                    ).status_code == 400
    assert api.post("/api/shopee/known", json={"item_ids": ["zz"]}).status_code == 400


def test_save_existing_error_fails_that_item_only(api, monkeypatch):
    real = store.save_item_stats

    def boom(c, iid, stats, at):
        if iid == "777":
            raise RuntimeError("disk full")
        return real(c, iid, stats, at)

    monkeypatch.setattr(store, "save_item_stats", boom)
    r = api.post("/api/shopee/save", json={"items": [
        item("777", target="existing", product_id="P0002"),
        item("778", target="existing", product_id="P0002")]}).json()["results"]
    assert (r[0]["state"], r[0]["error"]) == ("failed", "disk full")
    assert r[1]["state"] == "linked"


def test_new_product_numbers_failure_still_added(api, monkeypatch):
    def boom(c, iid, stats, at):
        raise RuntimeError("disk full")

    monkeypatch.setattr(store, "save_item_stats", boom)
    api.post("/api/shopee/save", json={"items": [item("888", target="new")]})
    wait_until(lambda: any(s["item_id"] == "888" and s["state"] == "added"
                           for s in api.get("/api/shopee/saves").json()))
    s = next(s for s in api.get("/api/shopee/saves").json() if s["item_id"] == "888")
    assert s["product_id"] and "disk full" in s["error"]


def test_save_linked_item_error_fails_that_item_only(api, monkeypatch):
    real = store.save_item_stats

    def boom(c, iid, stats, at):
        if iid == "111":
            raise RuntimeError("Traceback\nOSError: disk full")
        return real(c, iid, stats, at)

    monkeypatch.setattr(store, "save_item_stats", boom)
    r = api.post("/api/shopee/save", json={"items": [
        item("111", target="new"),
        item("222", target="existing", product_id="P0002")]}).json()["results"]
    assert r[0] == {"item_id": "111", "state": "failed", "product_id": "P0001",
                    "error": "disk full"}
    assert r[1]["state"] == "linked"


def test_stats_time_is_capture_time(api):
    api.post("/api/shopee/save", json={"items": [
        item("111", target="new", captured_at=1_700_000_000.0),
        item("222", target="existing", product_id="P0002", captured_at=1_700_000_100.0),
        item("555", target="new", captured_at=1_700_000_200.0)]})
    assert link_of(api, "111")["stats_at"] == 1_700_000_000.0
    assert link_of(api, "222")["stats_at"] == 1_700_000_100.0
    wait_until(lambda: any(s["item_id"] == "555" and s["state"] == "added"
                           for s in api.get("/api/shopee/saves").json()))
    assert link_of(api, "555")["stats_at"] == 1_700_000_200.0
    # an older capture saved later still merges its numbers but keeps the newer time
    api.post("/api/shopee/save", json={"items": [
        item("111", target="new", captured_at=1_600_000_000.0, stats={"likes": 7})]})
    lk = link_of(api, "111")
    assert lk["stats_at"] == 1_700_000_000.0 and lk["stats"]["likes"] == 7


def test_stats_time_without_capture_time_is_now(api):
    before = time.time()
    api.post("/api/shopee/save", json={"items": [item("111", target="new")]})
    assert link_of(api, "111")["stats_at"] >= before


def test_finished_worker_keeps_a_newer_worker(monkeypatch):
    newer = threading.Thread(target=lambda: None)

    def idle():
        research._thread = newer  # a save started a new worker as this one went idle
        return None

    monkeypatch.setattr(research, "_next", idle)
    research._run()
    assert research._thread is newer
    research._thread = None


def saves_of(api):
    return {s["item_id"]: s for s in api.get("/api/shopee/saves").json()}


def test_group_becomes_one_new_product(api):
    items = [item(i, target="group", group="g1") for i in ("701", "702", "703")]
    r = api.post("/api/shopee/save", json={"items": items}).json()
    assert [x["state"] for x in r["results"]] == ["queued"] * 3
    wait_until(lambda: all(saves_of(api).get(i, {}).get("state") == "added"
                           for i in ("701", "702", "703")))
    s = saves_of(api)
    pid = s["701"]["product_id"]
    assert pid and s["702"]["product_id"] == pid and s["703"]["product_id"] == pid
    assert s["702"]["joined"] and s["703"]["joined"] and not s["701"].get("joined")
    assert [c[1] for c in api.calls] == ["701"]  # one product page, the first item's
    lk = link_of(api, "703")
    assert lk["product_id"] == pid and lk["seller"] == "Cilubaa"
    assert lk["stats"]["commission"] == 47464


def test_group_followers_wait_for_the_first(api):
    gate = threading.Event()
    real = research.worker.run_engine_sync

    def slow(args, timeout=0):
        gate.wait(5)
        return real(args, timeout)

    research.worker.run_engine_sync = slow
    try:
        api.post("/api/shopee/save", json={"items": [item(i, target="group", group="g")
                                                     for i in ("711", "712")]})
        wait_until(lambda: saves_of(api).get("711", {}).get("state") == "adding")
        assert saves_of(api)["712"]["state"] == "waiting"
        gate.set()
        wait_until(lambda: saves_of(api).get("712", {}).get("state") == "added")
    finally:
        research.worker.run_engine_sync = real


def test_group_fails_together_when_its_product_fails(api):
    items = [item(i, target="group", group="g") for i in ("666", "721")]
    api.post("/api/shopee/save", json={"items": items})
    wait_until(lambda: saves_of(api).get("721", {}).get("state") == "failed")
    assert "no page" in saves_of(api)["721"]["error"]


def test_group_skips_items_already_on_a_product(api):
    items = [item("111", target="group", group="g"), item("731", target="group", group="g"),
             item("732", target="group", group="g")]
    r = api.post("/api/shopee/save", json={"items": items}).json()
    assert r["results"][0]["state"] == "updated"
    wait_until(lambda: saves_of(api).get("732", {}).get("state") == "added")
    assert [c[1] for c in api.calls] == ["731"]
    assert link_of(api, "732")["product_id"] == link_of(api, "731")["product_id"]


def test_group_of_one_is_a_new_product(api):
    api.post("/api/shopee/save", json={"items": [item("741", target="group", group="g")]})
    wait_until(lambda: saves_of(api).get("741", {}).get("state") == "added")
    assert not saves_of(api)["741"].get("joined")


def test_save_keeps_the_item_title_for_the_link(api):
    api.post("/api/shopee/save", json={"items": [item("111", name="Rompi Motor  Rider Vest XL")]})
    assert link_of(api, "111")["item_title"] == "Rompi Motor Rider Vest XL"
    api.post("/api/shopee/save", json={"items": [item("111", name="")]})
    assert link_of(api, "111")["item_title"] == "Rompi Motor Rider Vest XL"  # blank keeps it
