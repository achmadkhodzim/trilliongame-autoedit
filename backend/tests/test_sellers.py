"""GET /api/sellers: distinct videos per seller and per seller x product."""
# ruff: noqa: E501, F401, F811

import pytest

from app import accounts, db, scope, users
from app.sellers import seller_key
from tests.test_posts import L, _put, grant_all, login, media, owner, ready_job, uploader  # noqa

pytestmark = pytest.mark.real_auth


def test_one_video_with_two_links_of_a_seller_counts_once(uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1", "L2"], L)
    s = uploader.get("/api/sellers").json()["sellers"]
    assert s["shopee:S1"]["videos"] == 1
    assert s["shopee:S1"]["products"][L["P"]]["videos"] == 1


def test_seller_counts_videos_across_products(uploader, ready_job, L):
    a = accounts.list_accounts()[0]
    db.insert_job(id="r2", video="t2.mp4", status="done", ready=1.0, thumbnails=["x.jpg"],
                  account_id=a["id"], product_id="other", product_name="Other")
    grant_all()
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    _put(uploader, "r2", "shopee", "https://shopee.co.id/video/b", ["L9"], L)
    s = uploader.get("/api/sellers").json()["sellers"]
    assert s["shopee:S1"]["videos"] == 1 and s["shopee:S2"]["videos"] == 1
    assert s["shopee:S1"]["last_post"]


def test_sellers_follow_the_account_filter(uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    aid = db.get_job(ready_job)["account_id"]
    assert uploader.get("/api/sellers?account=nope").json()["sellers"] == {}
    assert uploader.get("/api/sellers?account=none").json()["sellers"] == {}
    assert uploader.get("/api/sellers?account=all").json()["sellers"]["shopee:S1"]["videos"] == 1
    assert uploader.get(f"/api/sellers?account={aid}").json()["sellers"]["shopee:S1"]["videos"] == 1


def test_sellers_follow_the_member_scope(uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    uid = [u for u in users.list_users() if u["username"] == "rina"][0]["id"]
    scope.set_accounts(uid, [])
    assert uploader.get("/api/sellers").json() == {"sellers": {}}


def test_seller_key_falls_back_to_the_name():
    assert seller_key("shopee", None, " Toko A ") == "shopee:name:toko a"
    assert seller_key("shopee", None, None) == "shopee:none"
    assert seller_key("shopee", "S1", "x") == "shopee:S1"
