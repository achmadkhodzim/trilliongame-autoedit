import json
import threading
import time

import pytest

from afstore.products import (
    LinkExists,
    add_link,
    canonicalize_links,
    connect,
    delete_product,
    get_link,
    get_product,
    import_legacy,
    item_stats,
    move_link,
    next_id,
    previous_stats,
    save_item_image,
    save_item_stats,
    save_item_title,
    save_product,
    shopee_ids_in_url,
    shopee_image_url,
)


@pytest.fixture
def c(tmp_path):
    con = connect(tmp_path / "t.sqlite3")
    yield con
    con.close()


def write(path, data):
    path.write_text(json.dumps(data), encoding="utf-8")


def test_ids_count_up_per_prefix_and_never_come_back(c):
    a = save_product(c, {"name": "Lipcream OMG"})
    b = save_product(c, {"name": "Rider Vest"})
    assert (a["id"], b["id"]) == ("P0001", "P0002")
    delete_product(c, "P0002")
    assert save_product(c, {"name": "X"})["id"] == "P0003"
    assert next_id(c, "V") == "V0001"
    c.execute("UPDATE id_counters SET last=9999 WHERE prefix='V'")
    assert next_id(c, "V") == "V10000"


def test_product_holds_links_of_both_platforms(c):
    p = save_product(c, {"name": "Lipcream OMG"})
    add_link(c, p["id"], "https://s.shopee.co.id/abc", item_id="111", shop_id="9")
    add_link(c, p["id"], "https://vt.tiktok.com/ZS123/", seller="OMG Official")
    got = get_product(c, p["id"])
    assert [lk["platform"] for lk in got["links"]] == ["shopee", "tiktok"]
    assert (got["url"], got["item_id"], got["shop_id"]) == (
        "https://shopee.co.id/product/9/111", "111", "9")  # known ids: the product page form


def test_a_shopee_item_lives_on_one_product(c):
    p1, p2 = save_product(c, {"name": "A"}), save_product(c, {"name": "B"})
    l1 = add_link(c, p1["id"], "https://shopee.co.id/product/9/111", item_id="111")
    with pytest.raises(LinkExists) as e:
        add_link(c, p2["id"], "https://s.shopee.co.id/zzz", item_id="111")
    assert e.value.product_id == p1["id"]
    again = add_link(c, p1["id"], "https://s.shopee.co.id/new", item_id="111")
    # no shop id yet: the pasted link stays
    assert again["id"] == l1["id"] and again["url"] == "https://s.shopee.co.id/new"
    again = add_link(c, p1["id"], "https://s.shopee.co.id/new", item_id="111", shop_id="9")
    assert again["url"] == "https://shopee.co.id/product/9/111"


def test_canonicalize_links_rewrites_shopee_links_with_ids_only(c):
    p = save_product(c, {"name": "A"})
    sql = ("INSERT INTO product_links "
           "(id, product_id, platform, url, item_id, shop_id, active, created) "
           "VALUES (?, ?, 'shopee', ?, ?, ?, 1, 0)")
    c.execute(sql, ("L9", p["id"], "https://s.shopee.co.id/abc", "111", "9"))
    c.execute(sql, ("L8", p["id"], "https://s.shopee.co.id/noids", None, None))
    add_link(c, p["id"], "https://vt.tiktok.com/x/")
    assert canonicalize_links(c) == 1
    assert get_link(c, "L9")["url"] == "https://shopee.co.id/product/9/111"
    assert get_link(c, "L8")["url"] == "https://s.shopee.co.id/noids"
    assert canonicalize_links(c) == 0


def test_ids_come_from_full_shopee_addresses_only():
    assert shopee_ids_in_url("https://shopee.co.id/Parfum-Wanita-i.676595853.28863593119?x=1") == (
        "676595853", "28863593119")
    assert shopee_ids_in_url("https://shopee.co.id/product/9/111") == ("9", "111")
    assert shopee_ids_in_url("https://s.shopee.co.id/abc") is None
    assert shopee_ids_in_url("https://evil.example/x-i.1.2345") is None
    assert shopee_ids_in_url(None) is None


def test_move_link_keeps_its_id(c):
    p1, p2 = save_product(c, {"name": "A"}), save_product(c, {"name": "B"})
    lk = add_link(c, p1["id"], "https://vt.tiktok.com/x/")
    assert move_link(c, lk["id"], p2["id"])["product_id"] == p2["id"]
    assert get_product(c, p1["id"])["links"] == [] and get_link(c, lk["id"])["id"] == lk["id"]
    with pytest.raises(KeyError):
        move_link(c, lk["id"], "P9999")


def test_unknown_platform_is_refused(c):
    p = save_product(c, {"name": "A"})
    with pytest.raises(ValueError):
        add_link(c, p["id"], "https://example.com/x")


def test_save_writes_only_product_fields(c):
    p = save_product(c, {"name": "A", "links": [{"x": 1}], "url": "u", "bogus": 1})
    assert get_product(c, p["id"])["links"] == [] and get_product(c, p["id"])["url"] is None


def test_import_legacy_once(tmp_path, c):  # Review Focus 4
    d = tmp_path / "products"
    d.mkdir()
    write(d / "111.json", {"id": "111", "shop_id": "9", "name": "Rider Vest",
                           "url": "https://s.shopee.co.id/x", "cover_title": "RIDER VEST",
                           "cover_title_source": "user", "file_name": "ridervest"})
    write(d / "last_match.json", [{"video": "v"}])
    assert import_legacy(c, d) == 1
    p = get_product(c, "P0001")
    assert (p["name"], p["cover_title"], p["file_name"], p["item_id"]) == (
        "Rider Vest", "RIDER VEST", "ridervest", "111")
    assert (d / "legacy" / "111.json").exists() and (d / "last_match.json").exists()
    assert import_legacy(c, d) == 0


def test_a_second_writer_waits_instead_of_failing(tmp_path):  # Review Focus 1
    db = tmp_path / "t.sqlite3"
    a, b = connect(db), connect(db)
    a.execute("BEGIN IMMEDIATE")
    a.execute("INSERT INTO id_counters VALUES ('Z', 1)")
    threading.Timer(0.3, a.commit).start()
    assert save_product(b, {"name": "late"})["id"] == "P0001"
    a.close()
    b.close()


def test_item_stats_merge_and_reach_links(c):
    p = save_product(c, {"name": "OMG"})
    add_link(c, p["id"], "https://shopee.co.id/product/9/111", item_id="111", shop_id="9")
    save_item_stats(c, "111", {"sold_month": 2000, "price": 27919, "junk": 1}, at=100.0)
    save_item_stats(c, "111", {"commission": 47464, "commission_pct": 17, "sold_month": None},
                    at=200.0)
    stats, at = item_stats(c, "111")
    assert stats == {"sold_month": 2000, "price": 27919, "commission": 47464,
                     "commission_pct": 17}
    assert at == 200.0
    lk = get_product(c, p["id"])["links"][0]
    assert lk["stats"]["commission"] == 47464 and lk["stats_at"] == 200.0


def test_no_offer_drops_old_commission(c):
    save_item_stats(c, "111", {"commission": 47464, "commission_pct": 17, "creators": 12,
                               "no_offer": False, "sold_month": 5}, at=100.0)
    merged = save_item_stats(c, "111", {"no_offer": True}, at=200.0)
    stats, _ = item_stats(c, "111")
    assert merged == stats == {"no_offer": True, "sold_month": 5}
    save_item_stats(c, "111", {"commission": 900, "commission_pct": 9, "no_offer": False},
                    at=300.0)
    assert item_stats(c, "111")[0] == {"no_offer": False, "sold_month": 5, "commission": 900,
                                       "commission_pct": 9}


def test_stats_time_only_moves_forward(c):
    save_item_stats(c, "111", {"price": 1000}, at=200.0)
    save_item_stats(c, "111", {"sold_month": 3}, at=150.0)  # an older capture saved later
    assert item_stats(c, "111") == ({"price": 1000, "sold_month": 3}, 200.0)
    save_item_stats(c, "111", {"price": 1200}, at=250.0)
    assert item_stats(c, "111") == ({"price": 1200, "sold_month": 3}, 250.0)


def test_stats_merge_waits_for_another_writer(tmp_path):
    db = tmp_path / "t.sqlite3"
    a, b = connect(db), connect(db)
    save_item_stats(a, "111", {"price": 1}, at=1.0)
    a.execute("BEGIN IMMEDIATE")
    a.execute("UPDATE link_stats SET data=? WHERE item_id='111'", ('{"price": 1, "likes": 4}',))
    threading.Timer(0.3, a.commit).start()
    assert save_item_stats(b, "111", {"rating": 4.9}, at=2.0) == {
        "price": 1, "likes": 4, "rating": 4.9}  # read after a's commit, not before
    a.close()
    b.close()


def test_link_without_stats_has_none(c):
    p = save_product(c, {"name": "X"})
    add_link(c, p["id"], "https://s.shopee.co.id/a", item_id="5")
    lk = get_product(c, p["id"])["links"][0]
    assert lk["stats"] is None and lk["stats_at"] is None


def test_shopee_image_url_only_takes_shopee_photos():
    base = "https://down-id.img.susercontent.com/file/"
    tn = "https://down-id.img.susercontent.com/file/id-11134207-7r98o-abc_tn"
    assert shopee_image_url(tn) == base + "id-11134207-7r98o-abc"
    cf = "https://cf.shopee.co.id.susercontent.com/file/sg-1111-abcdefgh"
    assert shopee_image_url(cf) == base + "sg-1111-abcdefgh"
    assert shopee_image_url("abcdef1234567890") == base + "abcdef1234567890"
    assert shopee_image_url("https://cf.shopee.co.id/file/id-11134207-7rbk3-mam88pogibnc5b") == (
        base + "id-11134207-7rbk3-mam88pogibnc5b")
    resized = "https://down-id.img.susercontent.com/file/id-11134207-7r98o@resize_w450_nl.webp"
    assert shopee_image_url(resized) == base + "id-11134207-7r98o"
    assert shopee_image_url("https://evil.example/file/abcdef1234567890") is None
    assert shopee_image_url("javascript:alert(1)") is None
    assert shopee_image_url("") is None and shopee_image_url(None) is None


def test_links_carry_their_item_photo(c):
    p = save_product(c, {"name": "Serum"})
    add_link(c, p["id"], "https://s.shopee.co.id/abc", item_id="111", shop_id="9")
    add_link(c, p["id"], "https://vt.tiktok.com/ZS123/", seller="OMG Official")
    pic = "https://down-id.img.susercontent.com/file/abcdefgh123"
    assert save_item_image(c, "111", "https://x.susercontent.com/file/abcdefgh123") == pic
    assert save_item_image(c, "111", "not a photo") is None  # keeps the stored one
    links = {lk["platform"]: lk for lk in get_product(c, p["id"])["links"]}
    assert links["shopee"]["image"] == "https://down-id.img.susercontent.com/file/abcdefgh123"
    assert links["tiktok"]["image"] is None


def test_links_carry_their_item_title(c):
    p = save_product(c, {"name": "Serum"})
    add_link(c, p["id"], "https://s.shopee.co.id/abc", item_id="111", shop_id="9")
    add_link(c, p["id"], "https://vt.tiktok.com/ZS123/", seller="OMG Official")
    assert save_item_title(c, "111", "  Serum  Wajah" + chr(10) + "30ml ") == "Serum Wajah 30ml"
    assert save_item_title(c, "111", "   ") is None  # keeps the stored one
    assert save_item_title(c, "111", None) is None
    links = {lk["platform"]: lk for lk in get_product(c, p["id"])["links"]}
    assert links["shopee"]["item_title"] == "Serum Wajah 30ml"
    assert links["tiktok"]["item_title"] is None
    assert len(save_item_title(c, "111", "x" * 500) or "") == 255


def _day(d: int, hour: int = 12) -> float:
    """Local time on day `d` of December 2026 (noon unless given), so the day never shifts."""
    return time.mktime((2026, 12, d, hour, 0, 0, 0, 0, -1))


def _history(c, item="111"):
    return [(r["day"], json.loads(r["data"])["sold_month"]) for r in c.execute(
        "SELECT day, data FROM link_stats_history WHERE item_id=? ORDER BY day", (item,))]


def test_history_one_row_per_day(c):
    save_item_stats(c, "111", {"sold_month": 100}, at=_day(1, 12))
    save_item_stats(c, "111", {"sold_month": 110}, at=_day(1, 13))
    save_item_stats(c, "111", {"sold_month": 150}, at=_day(2))
    assert _history(c) == [("2026-12-01", 110), ("2026-12-02", 150)]


def test_history_only_for_sales_reads(c):
    save_item_stats(c, "111", {"price": 1000}, at=_day(1))
    assert _history(c) == []


def test_history_seeds_old_numbers(c):
    c.execute("INSERT INTO link_stats(item_id, data, at) VALUES ('111', ?, ?)",
              (json.dumps({"sold_month": 400}), _day(1)))  # read before history existed
    c.commit()
    save_item_stats(c, "111", {"sold_month": 500}, at=_day(3))
    assert _history(c) == [("2026-12-01", 400), ("2026-12-03", 500)]


def test_history_ignores_older_capture(c):
    save_item_stats(c, "111", {"sold_month": 300}, at=_day(5))
    save_item_stats(c, "111", {"sold_month": 200}, at=_day(4))  # an older capture saved later
    save_item_stats(c, "111", {"sold_month": 250}, at=_day(5, 9))  # same day, but older
    assert _history(c) == [("2026-12-05", 300)]


def test_previous_stats_is_from_an_earlier_day(c):
    save_item_stats(c, "111", {"sold_month": 100}, at=_day(1))
    save_item_stats(c, "111", {"sold_month": 150}, at=_day(2, 9))
    save_item_stats(c, "111", {"sold_month": 160}, at=_day(2, 15))
    save_item_stats(c, "222", {"sold_month": 9}, at=_day(2))  # only one day: no previous
    prev = previous_stats(c)
    assert prev["111"] == ({"sold_month": 100}, _day(1))
    assert "222" not in prev


def test_previous_stats_ignores_reads_without_sales(c):
    save_item_stats(c, "111", {"sold_month": 1800}, at=_day(1))
    save_item_stats(c, "111", {"sold_month": 2100}, at=_day(3))
    save_item_stats(c, "111", {"commission": 900, "commission_pct": 9}, at=_day(5))  # offer
    save_item_stats(c, "222", {"sold_month": 9}, at=_day(1))
    save_item_stats(c, "222", {"commission": 5}, at=_day(4))  # 1 sales day
    prev = previous_stats(c)
    assert prev["111"] == ({"sold_month": 1800}, _day(1))
    assert "222" not in prev
