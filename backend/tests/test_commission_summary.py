from pathlib import Path

from app import commission as cm

FIX = Path(__file__).parent / "fixtures" / "commission_sample.csv"


def _lines() -> list[dict]:
    return cm.parse_report(FIX.read_bytes())


def _counted(lines: list[dict], f: cm.Filters | None = None) -> dict:
    return cm.summarize(lines, f or cm.Filters(), None, None, False)


def test_tiles_count_pending_and_completed_only():
    t = _counted(_lines())["tiles"]
    assert t["orders"] == 5
    assert t["sales"] == 10000 + 20000 + 5000 + 30000 + 10000 + 4000
    assert t["commission"] == 1800 + 3600 + 150 + 0 + 1800 + 680
    assert t["unpaid_orders"] == 1
    assert t["unpaid_sales"] == 8000
    assert t["cancelled_lines"] == 1
    assert t["cancelled_orders"] == 1
    # Shopee zeroes Nilai Pembelian on cancelled lines; the refunded amount is their value
    assert t["cancelled_value"] == sum(x["refund"] for x in _lines() if x["status"] == "cancelled")
    assert t["cancelled_value"] > 0 and "cancelled_sales" not in t
    assert "cancel_rate" not in t
    assert t["refund"] == 9800
    assert t["new_buyers"] == 1
    assert t["mine_commission"] is None and t["matched_products"] is None


def test_rate_is_zero_without_sales():
    out = _counted([])
    assert out["tiles"]["rate"] == 0
    assert out["tiles"]["orders"] == 0 and out["tiles"]["cancelled_orders"] == 0
    for k in ("pct_groups", "stores", "categories", "offers", "products"):
        assert out[k] == []
    assert all(c["sales"] == 0 for c in out["channels"])
    assert all(b["orders"] == 0 for b in out["delay"])
    assert out["split"] == {"shopee": 0, "xtra": 0}
    assert out["series"]["unit"] == "hour" and len(out["series"]["points"]) == 24


def test_pct_groups_by_integer_rate():
    g = {x["pct"]: x for x in _counted(_lines())["pct_groups"]}
    assert sorted(g) == [0, 3, 17, 18]
    assert g[18]["sales"] == 40000 and g[18]["items"] == 2 and g[18]["stores"] == 1
    assert g[3]["sales"] == 5000
    assert g[0]["sales"] == 30000
    assert g[17]["sales"] == 4000


def test_product_rate_is_the_one_with_most_sales():
    p = {x["item_id"]: x for x in _counted(_lines())["products"]}
    assert (p["I2"]["pct"], p["I2"]["pct_lo"], p["I2"]["pct_hi"]) == (18, 3, 18)
    assert p["I2"]["app"] is None


def test_product_carries_its_l2_category():
    lines = _lines()
    out = {x["item_id"]: x for x in _counted(lines)["products"]}
    for iid, p in out.items():
        assert p["l2"] == next(x["l2"] for x in lines if x["item_id"] == iid)
    assert any(p["l2"] for p in out.values())
    # lines that disagree: the one with the most sales wins
    a, b = dict(lines[0]), dict(lines[0])
    a.update(l2="small", sales=1)
    b.update(l2="big", sales=999)
    assert cm._l2([a, b]) == "big"
    assert cm._l2([{**a, "l2": ""}]) == ""


def test_channels_group_platform():
    ch = {c["channel"]: c for c in _counted(_lines())["channels"]}
    assert set(ch) == {"live", "video", "social", "other"}
    assert ch["live"]["raw"] == ["Shopeelive-Shopee"]
    assert ch["video"]["raw"] == ["ShopeeVideo-Shopee"]
    assert ch["social"]["raw"] == ["Instagram"]
    assert ch["social"]["sales"] == 4000
    assert ch["other"]["sales"] == 0 and ch["other"]["raw"] == []
    assert cm.channel_of("TikTok Shop") == "social" and cm.channel_of("") == "other"


def test_channels_ignore_the_channel_filter_but_tiles_do_not():
    lines = _lines()
    base = {c["channel"]: c["orders"] for c in _counted(lines)["channels"]}
    out = _counted(lines, cm.Filters(channel="social"))
    assert {c["channel"]: c["orders"] for c in out["channels"]} == base
    assert out["tiles"]["orders"] == 1 and out["tiles"]["sales"] == 4000


def test_series_is_hourly_for_one_day_and_daily_for_more():
    lines = _lines()
    day = [x for x in lines if x["order_time"].startswith("2026-12-12")]
    s = _counted(day)
    assert s["series"]["unit"] == "hour" and len(s["series"]["points"]) == 24
    assert s["heatmap"] is None
    p0 = s["series"]["points"][0]
    assert p0["key"] == "00" and p0["sales"] == 10000 + 20000 + 4000
    allx = _counted(lines)
    assert allx["series"]["unit"] == "day" and len(allx["series"]["points"]) == 2
    assert allx["heatmap"] is not None


def test_delay_buckets_by_order():
    d = {b["bucket"]: b["orders"] for b in _counted(_lines())["delay"]}
    assert list(d) == ["1m", "5m", "15m", "1h", "1d", "more"]
    assert d["1m"] >= 1 and d["1d"] == 1
    assert sum(d.values()) == 4  # O3 has no click


def test_filters_store_pct_channel_and_mine():
    lines = _lines()
    assert _counted(lines, cm.Filters(shop_id="S2"))["tiles"]["orders"] == 1
    t = _counted(lines, cm.Filters(pct_min=17, pct_max=18))["tiles"]
    assert t["sales"] == 10000 + 20000 + 10000 + 4000
    t = _counted(lines, cm.Filters(channel="social"))["tiles"]
    assert t["sales"] == 4000 and t["orders"] == 1
    match = {"I1": {"product_id": "P1", "name": "x", "videos": 2, "posted": 1, "helper_pct": 5}}
    out = cm.summarize(lines, cm.Filters(mine=True), match, None, False)
    assert out["tiles"]["sales"] == 20000
    assert out["tiles"]["mine_commission"] == 3600 == out["tiles"]["commission"]
    assert out["tiles"]["matched_products"] == 1
    assert out["products"][0]["app"]["product_id"] == "P1"


def test_status_filter_counts_that_status_only():
    t = _counted(_lines(), cm.Filters(status="unpaid"))["tiles"]
    assert t["orders"] == 1 and t["sales"] == 8000


def test_prev_only_when_covered():
    lines = _lines()
    a = cm.summarize(lines, cm.Filters(), None, lines[:2], False)
    assert a["prev"] is None
    b = cm.summarize(lines, cm.Filters(), None, lines[:2], True)
    assert set(b["prev"]) == set(b["tiles"]) and b["prev"]["orders"] == 2


def test_scale_guard_100k_lines_summarize_under_two_seconds():
    """SCALE GUARD (timing): summarize must not rescan every line per item or store."""
    import time

    base = _lines()[0]
    lines = []
    for i in range(100_000):
        lines.append({**base, "order_id": f"O{i}", "item_id": f"I{i % 5000}",
                      "shop_id": f"S{i % 100}", "shop_name": f"Toko {i % 100}",
                      "item_name": f"Item {i % 5000}", "status": "pending",
                      "order_time": f"2026-12-{1 + i % 7:02d} {i % 24:02d}:00:00",
                      "sales": 1000.0, "commission": 100.0, "qty": 1})
    t0 = time.perf_counter()
    out = cm.summarize(lines, cm.Filters(), None, None, False)
    took = time.perf_counter() - t0
    assert len(out["products"]) == 5000 and len(out["stores"]) == 100
    assert took < 2.0, f"summarize took {took:.1f}s"


def test_filters_payload_lists_l2_under_each_l1():
    f = _counted(_lines())["filters"]
    assert set(f["l2"]) == set(f["l1"])
    assert all(v == sorted(v) and v for v in f["l2"].values())
    assert "Kosmetik" in f["l2"]["Perawatan & Kecantikan"]


def test_every_status_filter_summarizes_without_error():
    for st in ("pending", "completed", "unpaid", "cancelled"):
        out = _counted(_lines(), cm.Filters(status=st))
        assert out["tiles"]["orders"] >= 0 and isinstance(out["products"], list)
    assert _counted(_lines(), cm.Filters(status="unpaid"))["tiles"]["orders"] == 1


def _with_rates(*rates: float) -> list[dict]:
    base = _lines()[0]
    return [{**base, "order_id": f"R{i}", "item_id": f"RI{i}", "status": "completed",
             "pct_shopee": r, "pct_xtra": 0.0, "sales": 1000.0, "commission": 10.0}
            for i, r in enumerate(rates)]


def test_pct_is_exact_not_rounded():
    out = _counted(_with_rates(2.5, 9.32))["products"]
    assert {p["item_id"]: p["pct"] for p in out} == {"RI0": 2.5, "RI1": 9.32}
    assert cm._pct({"pct_shopee": 0.1, "pct_xtra": 0.2}) == 0.3


def test_pct_groups_keep_fractions_apart_and_sorted():
    g = _counted(_with_rates(3, 2.5, 3, 22.01))["pct_groups"]
    assert [x["pct"] for x in g] == [2.5, 3, 22.01]


def test_pct_lt_is_an_exclusive_upper_bound():
    lines = _with_rates(0, 9.32, 10, 14.99, 15)
    for f, want in (
        (cm.Filters(pct_min=0.01, pct_lt=10), 1),
        (cm.Filters(pct_min=10, pct_lt=15), 2),
        (cm.Filters(pct_min=15), 1),
        (cm.Filters(pct_max=0, pct_min=0), 1),
    ):
        assert _counted(lines, f)["tiles"]["orders"] == want


def test_bar_click_filters_one_exact_rate():
    lines = _with_rates(2, 2.5, 3, 2.5)
    t = _counted(lines, cm.Filters(pct_min=2.5, pct_max=2.5))["tiles"]
    assert t["orders"] == 2


def test_unpaid_lines_are_not_in_sales():
    t = _counted(_lines())["tiles"]
    unpaid = sum(x["sales"] for x in _lines() if x["status"] == "unpaid")
    assert unpaid == 8000 and t["unpaid_sales"] == 8000
    kept = ("pending", "completed")
    assert t["sales"] == sum(x["sales"] for x in _lines() if x["status"] in kept)


def test_products_and_stores_count_cancelled_orders_not_a_percent():
    lines = _lines()
    out = _counted(lines)
    cancelled = [x for x in lines if x["status"] == "cancelled"]
    for p in out["products"]:
        want = len({x["order_id"] for x in cancelled if x["item_id"] == p["item_id"]})
        assert p["cancelled"] == want and "cancel_rate" not in p
    for s in out["stores"]:
        want = len({x["order_id"] for x in cancelled if x["shop_id"] == s["shop_id"]})
        assert s["cancelled"] == want and "cancel_rate" not in s
    assert sum(p["cancelled"] for p in out["products"]) >= 1


def test_channels_add_up_to_the_tiles():
    """Each tile has a per-channel breakdown on the page: money and items add up exactly; an order
    in two channels counts in both, so order counts only add up to at least the tile."""
    out = _counted(_lines())
    t = out["tiles"]
    for k in ("sales", "commission", "items_sold"):
        assert sum(c[k] for c in out["channels"]) == t[k], k
    for k in ("orders", "new_buyers"):
        assert sum(c[k] for c in out["channels"]) >= t[k] >= max(c[k] for c in out["channels"]), k


def test_daily_points_carry_sold_and_new_buyers():
    """The daily table shows every tile per day, so each point carries the tiles' numbers."""
    out = _counted(_lines())
    pts = out["series"]["points"]
    for k in ("orders", "sales", "commission", "items_sold", "new_buyers"):
        assert all(k in p for p in pts), k
    assert sum(p["items_sold"] for p in pts) == out["tiles"]["items_sold"]
    assert sum(p["new_buyers"] for p in pts) >= out["tiles"]["new_buyers"]
