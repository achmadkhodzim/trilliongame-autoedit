"""Riset produk: every seller link as a flat row with its numbers, the earlier reading, the
videos made with it and its open task; owner only."""
# ruff: noqa: E501, F811

import time

import pytest
from afstore import products as store

from app import accounts, users
from app import products as prod
from tests.test_posts import L, login, media  # noqa: F401
from tests.test_tasks import _job, _report

pytestmark = pytest.mark.real_auth


def _day(d: int) -> float:
    return time.mktime((2026, 12, d, 12, 0, 0, 0, 0, -1))


def test_owner_gets_flat_rows(login, L):
    a1 = accounts.create_account("Akun 1", "akun1")["id"]
    owner = login("akhoz")
    with prod.db() as c:
        store.save_item_stats(c, "101", {"sold_month": 1800, "commission": 5000}, at=_day(1))
        store.save_item_stats(c, "101", {"sold_month": 2100}, at=_day(3))
    _job("j1", a1)
    _report("j1", "shopee", [L["L1"]], time.time(), a1)
    t = owner.post("/api/tasks", json={"link_ids": [L["L1"]], "target": 4}).json()[0]
    rows = {r["id"]: r for r in owner.get("/api/research/links").json()}
    assert set(rows) == {L["L1"], L["L2"], L["L3"], L["L4"], L["L9"]}
    r = rows[L["L1"]]
    assert r["product_name"] == "Vest" and r["platform"] == "shopee" and r["seller"] == "HEURA Official Store"
    assert r["stats"] == {"sold_month": 2100, "commission": 5000} and r["stats_at"] == _day(3)
    assert r["prev_sold_month"] == 1800 and r["prev_at"] == _day(1)
    assert r["videos"] == 1 and r["posts"] == 1 and r["last_post"]
    assert r["task"]["id"] == t["id"] and r["task"]["target"] == 4
    other = rows[L["L3"]]
    assert other["stats"] is None and other["prev_sold_month"] is None and other["videos"] == 0 and other["task"] is None
    assert rows[L["L4"]]["active"] is False


def test_account_narrows_videos(login, L):
    a1 = accounts.create_account("Akun 1", "akun1")["id"]
    a2 = accounts.create_account("Akun 2", "akun2")["id"]
    owner = login("akhoz")
    _job("j1", a1)
    _report("j1", "shopee", [L["L1"]], time.time(), a1)
    _job("j2", a2)
    _report("j2", "shopee", [L["L1"]], time.time(), a2)
    vids = lambda q: {r["id"]: r["videos"] for r in owner.get(f"/api/research/links{q}").json()}[L["L1"]]  # noqa: E731
    assert vids("") == 2 and vids(f"?account={a2}") == 1


def test_members_refused(login, L):
    users.create_user("tia", "rahasia123", "talent")
    users.create_user("ida", "rahasia123", "admin")
    for name in ("rina", "tia", "ida"):
        assert login(name).get("/api/research/links").status_code == 403, name
