"""The catalog on the dashboard database: products with many links."""

from contextlib import closing
from types import SimpleNamespace

import pytest
from afstore import products as store
from afstore.products import LinkExists

from autoeditaff import catalog, shopee, titles


@pytest.fixture
def fx(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    st = SimpleNamespace(item="111", tmp=tmp_path)

    def fetch(url, dest, cfg):
        return {"item_id": st.item, "shop_id": "9", "name": f"Name {st.item}",
                "title": f"Title {st.item}", "url": f"https://shopee.co.id/product/9/{st.item}",
                "ref_photo": None, "note": None, "slug_name": "x"}
    monkeypatch.setattr(shopee, "fetch_product", fetch)
    monkeypatch.setattr(titles, "suggest", lambda *a, **k: {"title": "T"})
    monkeypatch.setattr(shopee, "short_name", lambda cfg, t: t[:20])
    return st


def product_with_links(name, items):
    with closing(catalog.db()) as c:
        p = store.save_product(c, {"name": name})
        for it in items:
            store.add_link(c, p["id"], f"https://shopee.co.id/product/9/{it}", item_id=it,
                           shop_id="9")
        return store.get_product(c, p["id"])


def test_second_link_of_the_same_item_refreshes_not_duplicates(fx):
    a = catalog.add_from_link("https://s.shopee.co.id/a", {})
    b = catalog.add_from_link("https://s.shopee.co.id/a", {})
    assert a["id"] == b["id"] == "P0001" and len(b["links"]) == 1
    # the link is kept in the one standard form (shop and item ids), not the short link
    assert b["url"] == "https://shopee.co.id/product/9/111"


def test_link_added_to_a_chosen_product(fx):
    p = catalog.add_from_link("https://s.shopee.co.id/a", {})  # item 111
    fx.item = "222"
    q = catalog.add_from_link("https://s.shopee.co.id/b", {}, product_id=p["id"])
    assert q["id"] == p["id"] and [lk["item_id"] for lk in q["links"]] == ["111", "222"]
    assert q["name"] == "Name 111" and q["title"] == "Title 111"  # the product keeps its own


def test_extension_fills_through_the_second_link(fx):  # Review Focus 5
    p = product_with_links("", ["111", "222"])
    e = catalog.fill_from_page("222", "9", "Lipcream OMG Matte 01", None, {})
    assert e["id"] == p["id"] and e["title"] == "Lipcream OMG Matte 01"


def test_legacy_item_id_still_finds_its_product(fx):  # Review Focus 2
    p = catalog.add_from_link("https://s.shopee.co.id/a", {})  # item 111
    assert catalog.find("111", "whatever")["id"] == p["id"]
    assert catalog.has("111") and catalog.get("111", {})["id"] == p["id"]
    assert catalog.cover_title(catalog.find("111", "x"), "x") == "T"


def test_link_on_another_product_is_refused(fx):
    catalog.add_from_link("https://s.shopee.co.id/a", {})
    other = catalog.save({"name": "Other"})
    with pytest.raises(LinkExists, match=r"already on Name 111 \(P0001\)"):
        catalog.add_from_link("https://s.shopee.co.id/a", {}, product_id=other["id"])


def test_old_catalog_files_are_moved_in_on_first_use(fx):
    import json

    d = catalog.catalog_dir()
    (d / "555.json").write_text(json.dumps({"id": "555", "name": "Old", "url":
                                            "https://s.shopee.co.id/o"}), encoding="utf-8")
    assert catalog.find("555", "x")["name"] == "Old"
    assert (d / "legacy" / "555.json").exists()


def test_filling_does_not_lock_the_database_while_the_llm_writes(fx, monkeypatch):  # final review
    import sqlite3

    p = product_with_links("", [])
    with closing(catalog.db()) as c:  # a link without a shop id (an affiliate short link)
        store.add_link(c, p["id"], "https://s.shopee.co.id/short", item_id="333")
    seen = []

    def name_from_llm(cfg, title):
        other = sqlite3.connect(fx.tmp / "dashboard.sqlite3", timeout=0.2)
        try:
            other.execute("UPDATE id_counters SET last = last WHERE prefix = 'P'")
            other.commit()
            seen.append("wrote")
        finally:
            other.close()
        return "Lipcream"
    monkeypatch.setattr(shopee, "short_name", name_from_llm)
    e = catalog.fill_from_page("333", "9", "Lipcream OMG", None, {})
    assert seen == ["wrote"] and e["name"] == "Lipcream" and e["shop_id"] == "9"


def test_extension_names_a_new_product_with_its_shopee_title(fx, monkeypatch):
    monkeypatch.setattr(shopee, "short_name", lambda cfg, t: pytest.fail("no AI name wanted"))
    e = catalog.fill_from_page("444", "9", "Lipcream OMG  Matte 01", None, {},
                               name=" Lipcream OMG  Matte 01 ")
    assert e["name"] == "Lipcream OMG Matte 01" and e["title"] == "Lipcream OMG Matte 01"


def test_extension_name_keeps_a_name_the_product_has(fx):
    p = product_with_links("Kept", ["555"])
    e = catalog.fill_from_page("555", "9", "Other title", None, {}, name="Other title")
    assert e["id"] == p["id"] and e["name"] == "Kept"
