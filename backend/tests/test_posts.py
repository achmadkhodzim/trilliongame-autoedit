"""Download records: who downloaded each video, and no download without an account."""
# ruff: noqa: E501

import pytest
from fastapi.testclient import TestClient

from app import accounts, db, downloads, scope, users
from app.main import app

pytestmark = pytest.mark.real_auth


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    return tmp_path.resolve()


@pytest.fixture
def owner_client(media):
    users.create_user("akhoz", "rahasia123", "owner")
    c = TestClient(app)
    r = c.post("/api/login", json={"username": "akhoz", "password": "rahasia123"})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture
def done_job(media, monkeypatch):
    a = accounts.create_account("Akun 1", "akun1")
    out = media / "output"
    out.mkdir()
    (out / "j1.mp4").write_bytes(b"render")
    (out / "j1_thumb1.jpg").write_bytes(b"cover")
    (media / "work" / "j1").mkdir(parents=True)
    db.insert_job(id="j1", video="take.mp4", status="done", output=str(out / "j1.mp4"),
                  thumbnails=[str(out / "j1_thumb1.jpg")], file_name="vest_1", account_id=a["id"])
    grant_all()

    def fake_prepare(job, output, cover):
        p = downloads.file_path(job["id"])
        p.write_bytes(b"download")
        return p

    monkeypatch.setattr(downloads, "prepare", fake_prepare)
    return "j1"


def test_each_download_is_recorded(owner_client, done_job):
    owner_client.post(f"/api/jobs/{done_job}/download")
    for _ in range(2):
        assert owner_client.get(f"/api/jobs/{done_job}/download-file").status_code == 200
    owner_client.head(f"/api/jobs/{done_job}/download-file")
    d = owner_client.get(f"/api/jobs/{done_job}/downloads").json()
    assert len(d) == 2 and d[0]["file_name"].endswith(".mp4")
    assert d[0]["display_name"] and d[0]["user_id"] and d[0]["at"] >= d[1]["at"]


def test_no_account_no_download(owner_client, done_job):
    db.update_job(done_job, account_id=None)
    r = owner_client.post(f"/api/jobs/{done_job}/download")
    assert r.status_code == 409 and r.json()["detail"] == "Set an account first"
    r = owner_client.get(f"/api/jobs/{done_job}/download-file")
    assert r.status_code == 409 and r.json()["detail"] == "Set an account first"
    assert owner_client.get(f"/api/jobs/{done_job}/downloads").json() == []


# ---------- upload reports ----------

def grant_all():
    """Members see only the accounts they hold: hand every non-owner member every account."""
    ids = [a["id"] for a in accounts.list_accounts()]
    for u in users.list_users():
        if u["role"] != "owner":
            scope.set_accounts(u["id"], ids)


@pytest.fixture
def login(media):
    users.create_user("akhoz", "rahasia123", "owner")
    users.create_user("rina", "rahasia123", "uploader")
    users.create_user("sari", "rahasia123", "uploader")

    def _login(u):
        grant_all()
        c = TestClient(app)
        assert c.post("/api/login", json={"username": u, "password": "rahasia123"}).status_code == 200
        return c
    return _login


@pytest.fixture
def uploader(login):
    return login("rina")


@pytest.fixture
def uploader2(login):
    return login("sari")


@pytest.fixture
def owner(login):
    return login("akhoz")


@pytest.fixture
def L(media):
    """Real link ids by label: L1, L2 shopee, L3 tiktok, L4 inactive shopee (product P), L9 shopee of another product."""
    from afstore import products as store

    from app import products as prod
    with prod.db() as c:
        p = store.save_product(c, {"name": "Vest"})
        q = store.save_product(c, {"name": "Other"})
        ids = {"P": p["id"]}
        for lab, pid, url, item in [("L1", p["id"], "https://shopee.co.id/product/1/101", "101"),
                                    ("L2", p["id"], "https://shopee.co.id/product/1/102", "102"),
                                    ("L3", p["id"], "https://www.tiktok.com/t/ZS1/", None),
                                    ("L4", p["id"], "https://shopee.co.id/product/1/104", "104"),
                                    ("L9", q["id"], "https://shopee.co.id/product/1/109", "109")]:
            shop = {"L1": "S1", "L2": "S1", "L9": "S2"}.get(lab)
            ids[lab] = store.add_link(c, pid, url, item_id=item, shop_id=shop,
                                      seller="HEURA Official Store" if shop else None)["id"]
        c.execute("UPDATE product_links SET active=0 WHERE id=?", (ids["L4"],))
        c.commit()
    return ids


@pytest.fixture
def ready_job(media, L):
    a = accounts.create_account("Akun 1", "akun1")
    db.insert_job(id="r1", video="take.mp4", status="done", ready=1.0, thumbnails=["x.jpg"],
                  account_id=a["id"], product_id=L["P"], product_name="Vest")
    grant_all()
    return "r1"


def _put(c, jid, platform, url, labels, L):
    return c.put(f"/api/jobs/{jid}/posts/{platform}", json={"video_url": url, "link_ids": [L.get(x, x) for x in labels]})


def test_report_per_platform_and_state(uploader, ready_job, L):
    assert uploader.get(f"/api/jobs/{ready_job}").json()["upload_state"] == "ready"
    r = _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/abc", ["L1", "L2"], L)
    assert r.status_code == 200
    assert uploader.get(f"/api/jobs/{ready_job}").json()["upload_state"] == "shopee"
    _put(uploader, ready_job, "tiktok", "https://vt.tiktok.com/ZS1/", ["L3"], L)
    assert uploader.get(f"/api/jobs/{ready_job}").json()["upload_state"] == "both"
    assert {j["id"]: j["upload_state"] for j in uploader.get("/api/jobs").json()}[ready_job] == "both"
    got = uploader.get(f"/api/jobs/{ready_job}/posts").json()
    assert got["shopee"]["link_ids"] == [L["L1"], L["L2"]] and got["shopee"]["reported_by_name"]


def test_link_stats_count_posts_and_distinct_videos(uploader, ready_job, L):
    from app import posts
    db.insert_job(id="r2", video="take2.mp4", status="done", ready=1.0, thumbnails=["x.jpg"],
                  account_id=db.get_job(ready_job)["account_id"], product_id=L["P"], product_name="Vest")
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    _put(uploader, ready_job, "tiktok", "https://vt.tiktok.com/ZS1/", ["L3"], L)
    _put(uploader, "r2", "shopee", "https://shopee.co.id/video/b", ["L1"], L)
    st = posts.link_stats()
    assert (st[L["L1"]]["posts"], st[L["L1"]]["videos"]) == (2, 2)
    assert (st[L["L3"]]["posts"], st[L["L3"]]["videos"]) == (1, 1)
    assert posts.stats_fields({})["videos"] == 0


def test_reporter_without_display_name_shows_the_username(uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/abc", [], L)
    got = uploader.get(f"/api/jobs/{ready_job}/posts").json()["shopee"]
    assert got["reported_by_name"] == "rina"  # not the U000n user id


@pytest.mark.parametrize("url,labels", [
    ("https://vt.tiktok.com/ZS1/", ["L1"]),
    ("https://shopee.co.id/video/a", ["L3"]),
    ("https://shopee.co.id/video/a", ["L4"]),
    ("https://shopee.co.id/video/a", ["L1", "L1"]),
    ("https://shopee.co.id/video/a", ["L1", "nope"]),
])
def test_bad_reports_change_nothing(uploader, ready_job, L, url, labels):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/ok", ["L1"], L)
    assert _put(uploader, ready_job, "shopee", url, labels, L).status_code == 400
    got = uploader.get(f"/api/jobs/{ready_job}/posts").json()["shopee"]
    assert got["link_ids"] == [L["L1"]] and got["video_url"].endswith("/ok")
    assert _put(uploader, ready_job, "youtube", url, [], L).status_code == 400


def test_a_report_carries_links_of_another_product(uploader, ready_job, L):
    # one video can need links of two products (OMG Lipcream and OMG Lipcream Ombre)
    r = _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1", "L9"], L)
    assert r.status_code == 200, r.text
    assert uploader.get(f"/api/jobs/{ready_job}/posts").json()["shopee"]["link_ids"] == [L["L1"], L["L9"]]


def test_limit_from_settings(owner, uploader, ready_job, L):
    assert owner.get("/api/settings").json()["link_limits"] == {"shopee": 6, "tiktok": None}
    owner.put("/api/settings", json={"link_limits": {"shopee": 1}})
    assert owner.get("/api/settings").json()["link_limits"] == {"shopee": 1, "tiktok": None}
    assert _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1", "L2"], L).status_code == 400
    assert owner.put("/api/settings", json={"link_limits": {"shopee": 0}}).status_code == 422


def test_only_reporter_or_owner_changes_a_report(uploader, uploader2, owner, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", [], L)
    r = _put(uploader2, ready_job, "shopee", "https://shopee.co.id/video/b", [], L)
    assert r.status_code == 403 and r.json()["detail"] == "Only the reporter or the owner can change this report"
    assert uploader2.delete(f"/api/jobs/{ready_job}/posts/shopee").status_code == 403
    assert _put(owner, ready_job, "shopee", "https://shopee.co.id/video/c", ["L1"], L).status_code == 200
    assert owner.delete(f"/api/jobs/{ready_job}/posts/shopee").status_code == 200
    assert owner.delete(f"/api/jobs/{ready_job}/posts/shopee").status_code == 200
    assert uploader.get(f"/api/jobs/{ready_job}/posts").json() == {}


def test_reported_video_is_locked(owner, uploader, ready_job, L):
    _put(uploader, ready_job, "tiktok", "https://vt.tiktok.com/ZS1/", [], L)
    for r in (owner.post(f"/api/jobs/{ready_job}/change-product", json={"product": "Other"}),
              owner.delete(f"/api/jobs/{ready_job}"),
              owner.put(f"/api/jobs/{ready_job}/account", json={"account_id": None})):
        assert r.status_code == 409 and r.json()["detail"] == "Remove its upload reports first"
    assert db.get_job(ready_job)["account_id"]


def test_not_ready_or_no_account(uploader, owner, ready_job, L):
    db.update_job(ready_job, ready=None)
    assert _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", [], L).status_code == 409
    db.update_job(ready_job, ready=1.0, account_id=None)
    # a video with no account is invisible to uploaders now, so the owner meets the rule
    r = _put(owner, ready_job, "shopee", "https://shopee.co.id/video/a", [], L)
    assert r.status_code == 409 and r.json()["detail"] == "Set an account first"


def test_existing_report_stays_editable_after_ready_cleared(uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    db.update_job(ready_job, ready=None)
    assert _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/b", ["L2"], L).status_code == 200


def test_talent_cannot_report(login, ready_job, L, owner):
    owner.post("/api/users", json={"username": "tal", "password": "rahasia123", "role": "talent"})
    t = login("tal")
    assert t.get(f"/api/jobs/{ready_job}/posts").status_code == 403


def test_admin_cannot_use_reports(login, owner, ready_job, L):
    owner.post("/api/users", json={"username": "adm", "password": "rahasia123", "role": "admin"})
    a = login("adm")
    assert a.get(f"/api/jobs/{ready_job}/posts").status_code == 403
    assert _put(a, ready_job, "shopee", "https://shopee.co.id/video/a", [], L).status_code == 403
    assert a.delete(f"/api/jobs/{ready_job}/posts/shopee").status_code == 403


def test_set_product_is_locked_by_reports(owner, uploader, ready_job, L):
    _put(uploader, ready_job, "tiktok", "https://vt.tiktok.com/ZS1/", [], L)
    before = db.get_job(ready_job)["product_id"]
    r = owner.post(f"/api/jobs/{ready_job}/product", json={"product": "Other"})
    assert r.status_code == 409 and r.json()["detail"] == "Remove its upload reports first"
    assert db.get_job(ready_job)["product_id"] == before


def _race(monkeypatch, action):
    from app import posts as posts_mod
    real = posts_mod.prod.list_products

    def list_products():
        monkeypatch.setattr(posts_mod.prod, "list_products", real)
        action()
        return real()
    monkeypatch.setattr(posts_mod.prod, "list_products", list_products)


def test_first_report_racing_another_does_not_500(uploader, uploader2, ready_job, L, monkeypatch):
    from app import posts as posts_mod
    other = {"id": [u for u in users.list_users() if u["username"] == "sari"][0]["id"], "role": "uploader"}
    job = db.get_job(ready_job)
    _race(monkeypatch, lambda: posts_mod.save_post(job, "shopee", "https://shopee.co.id/video/x", [], other))
    r = _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", [], L)
    assert r.status_code == 403
    assert uploader.get(f"/api/jobs/{ready_job}/posts").json()["shopee"]["video_url"].endswith("/x")


def test_report_deleted_mid_edit_leaves_no_orphan_links(uploader, ready_job, L, monkeypatch):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    from app import posts as posts_mod
    me = [u for u in users.list_users() if u["username"] == "rina"][0]
    _race(monkeypatch, lambda: posts_mod.delete_post(ready_job, "shopee", {"id": me["id"], "role": "uploader"}))
    r = _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/b", ["L2"], L)
    assert r.status_code == 200
    with db.conn() as c:
        assert c.execute("SELECT COUNT(*) FROM post_links WHERE post_id NOT IN (SELECT id FROM posts)").fetchone()[0] == 0
    assert uploader.get(f"/api/jobs/{ready_job}/posts").json()["shopee"]["link_ids"] == [L["L2"]]


# ---------- reports outlive later changes to their seller links ----------

def _store(fn):
    from afstore import products as store

    from app import products as prod
    with prod.db() as c:
        return fn(store, c)


def test_report_keeps_a_carried_link_turned_off_later(uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1", "L2"], L)
    _store(lambda s, c: s.update_link(c, L["L1"], active=False))
    r = _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/b", ["L1", "L2"], L)
    assert r.status_code == 200, r.text
    assert r.json()["link_ids"] == [L["L1"], L["L2"]] and r.json()["video_url"].endswith("/b")
    assert _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/c", ["L1", "L2", "L4"], L).status_code == 400


def test_report_keeps_a_carried_link_moved_to_another_product(uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    q = _store(lambda s, c: s.get_link(c, L["L9"])["product_id"])
    _store(lambda s, c: s.move_link(c, L["L1"], q))
    r = _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/b", ["L1"], L)
    assert r.status_code == 200, r.text
    assert r.json()["link_ids"] == [L["L1"]]
    # a carried link can be unticked, and once dropped it is checked like any new one: an
    # active link of another product may be ticked again, a turned-off one may not
    assert _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/b", [], L).status_code == 200
    assert _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/b", ["L1"], L).status_code == 200
    _store(lambda s, c: (c.execute("UPDATE product_links SET active=0 WHERE id=?", (L["L1"],)), c.commit()))
    assert _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/b", [], L).status_code == 200
    assert _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/b", ["L1"], L).status_code == 400


def test_report_keeps_a_carried_link_that_no_longer_exists(uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1", "L2"], L)
    _store(lambda s, c: s.delete_link(c, L["L1"]))
    r = _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/b", ["L1", "L2"], L)
    assert r.status_code == 200, r.text
    assert r.json()["link_ids"] == [L["L1"], L["L2"]]


def test_carried_links_still_count_toward_the_limit(owner, uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1", "L2"], L)
    _store(lambda s, c: s.update_link(c, L["L1"], active=False))
    owner.put("/api/settings", json={"link_limits": {"shopee": 1}})
    assert _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/b", ["L1", "L2"], L).status_code == 400


def test_a_carried_link_cannot_be_deleted(owner, uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    r = owner.delete(f"/api/links/{L['L1']}")
    assert r.status_code == 409 and r.json()["detail"] == "This link is on 1 upload report; turn it off instead"
    assert _store(lambda s, c: s.get_link(c, L["L1"])) is not None
    assert owner.delete(f"/api/links/{L['L2']}").status_code == 200  # an unposted link still goes


def test_a_product_with_carried_links_cannot_be_deleted(owner, uploader, ready_job, L, media):
    db.insert_job(id="r2", video="take2.mp4", status="done", ready=2.0, thumbnails=["y.jpg"],
                  account_id=db.get_job(ready_job)["account_id"], product_id=L["P"], product_name="Vest")
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1", "L2"], L)
    _put(uploader, "r2", "tiktok", "https://vt.tiktok.com/ZS2/", ["L3"], L)
    r = owner.delete(f"/api/products/{L['P']}")
    assert r.status_code == 409 and r.json()["detail"] == "Its links are on 2 upload reports; turn them off instead"
    assert _store(lambda s, c: s.get_product(c, L["P"])) is not None
    assert _store(lambda s, c: s.get_link(c, L["L1"])) is not None
    q = _store(lambda s, c: s.get_link(c, L["L9"])["product_id"])
    assert owner.delete(f"/api/products/{q}").status_code == 200  # no reports carry its links


# ---------- download records: Range requests ----------

def test_only_whole_file_gets_are_recorded(owner_client, done_job):
    owner_client.post(f"/api/jobs/{done_job}/download")
    downloads.file_path(done_job).write_bytes(b"x" * 300)  # long enough for a phone's later ranges
    assert owner_client.get(f"/api/jobs/{done_job}/download-file", headers={"Range": "bytes=100-"}).status_code == 206
    assert owner_client.get(f"/api/jobs/{done_job}/downloads").json() == []
    assert owner_client.get(f"/api/jobs/{done_job}/download-file").status_code == 200
    assert len(owner_client.get(f"/api/jobs/{done_job}/downloads").json()) == 1
    assert owner_client.get(f"/api/jobs/{done_job}/download-file", headers={"Range": "bytes=0-"}).status_code == 206
    assert len(owner_client.get(f"/api/jobs/{done_job}/downloads").json()) == 2


def test_a_link_lists_the_videos_that_carry_it(uploader, login, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1", "L9"], L)
    got = uploader.get(f"/api/links/{L['L9']}/videos").json()
    assert [(v["job_id"], v["platform"], v["video_url"]) for v in got] == [
        (ready_job, "shopee", "https://shopee.co.id/video/a")]
    v = got[0]
    assert v["product_id"] == L["P"] and v["product_name"] == "Vest"  # the video's own product
    assert v["account_name"] == "Akun 1" and v["reported_by_name"] == "rina" and v["reported_at"]
    assert v["n_thumbs"] == 1 and "video_id" in v and "chosen_thumb" in v and v["updated"]
    assert uploader.get(f"/api/links/{L['L2']}/videos").json() == []
    assert uploader.get("/api/links/L9999/videos").status_code == 404


def test_link_videos_follow_the_accounts_a_member_sees(uploader, owner, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    uid = [u for u in users.list_users() if u["username"] == "rina"][0]["id"]
    scope.set_accounts(uid, [])  # the owner takes the account away
    assert uploader.get(f"/api/links/{L['L1']}/videos").json() == []


def test_link_videos_take_an_account_filter(uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    aid = db.get_job(ready_job)["account_id"]
    assert len(uploader.get(f"/api/links/{L['L1']}/videos?account={aid}").json()) == 1
    assert uploader.get(f"/api/links/{L['L1']}/videos?account=none").json() == []


# ---------- "not OK for TikTok" reports ----------

def _reject(c, jid, reason, platform="tiktok"):
    return c.put(f"/api/jobs/{jid}/posts/{platform}", json={"ok": False, "reason": reason})


def test_tiktok_not_ok_keeps_the_reason_and_counts_as_handled(uploader, ready_job, L):
    r = _reject(uploader, ready_job, "  Ada logo brand lain  ")
    assert r.status_code == 200, r.text
    got = uploader.get(f"/api/jobs/{ready_job}/posts").json()["tiktok"]
    assert got["ok"] is False and got["reason"] == "Ada logo brand lain"
    assert got["video_url"] == "" and got["link_ids"] == []
    assert uploader.get(f"/api/jobs/{ready_job}").json()["upload_state"] == "tiktok"
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/abc", ["L1"], L)
    assert uploader.get(f"/api/jobs/{ready_job}").json()["upload_state"] == "both"


def test_a_posted_report_is_ok_with_no_reason(uploader, ready_job, L):
    _put(uploader, ready_job, "tiktok", "https://vt.tiktok.com/ZS1/", ["L3"], L)
    got = uploader.get(f"/api/jobs/{ready_job}/posts").json()["tiktok"]
    assert got["ok"] is True and got["reason"] is None


def test_not_ok_needs_a_reason_and_only_for_tiktok(uploader, ready_job, L):
    r = _reject(uploader, ready_job, "   ")
    assert r.status_code == 400 and r.json()["code"] == "reason_required"
    r = _reject(uploader, ready_job, "x" * 1001)
    assert r.status_code == 400 and r.json()["code"] == "reason_too_long"
    r = _reject(uploader, ready_job, "Tidak cocok", platform="shopee")
    assert r.status_code == 400 and r.json()["code"] == "only_tiktok_not_ok"
    assert uploader.get(f"/api/jobs/{ready_job}/posts").json() == {}


def test_not_ok_can_turn_into_a_post_and_back(uploader, ready_job, L):
    _reject(uploader, ready_job, "Musik kena copyright")
    _put(uploader, ready_job, "tiktok", "https://vt.tiktok.com/ZS1/", ["L3"], L)
    got = uploader.get(f"/api/jobs/{ready_job}/posts").json()["tiktok"]
    assert got["ok"] is True and got["reason"] is None and got["link_ids"] == [L["L3"]]
    _reject(uploader, ready_job, "Ternyata ada watermark")
    got = uploader.get(f"/api/jobs/{ready_job}/posts").json()["tiktok"]
    assert got["ok"] is False and got["link_ids"] == [] and got["video_url"] == ""


def test_not_ok_is_the_reporters_like_any_report(uploader, uploader2, ready_job, L):
    _reject(uploader, ready_job, "Ada wajah orang lain")
    assert _reject(uploader2, ready_job, "Lain").status_code == 403
    assert uploader2.delete(f"/api/jobs/{ready_job}/posts/tiktok").status_code == 403


def test_report_keeps_the_picked_link_order(uploader, ready_job, L):
    """The numbers ticked in the report are the post's basket order: saved and read back as picked, also after an edit."""
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/abc", ["L9", "L2", "L1"], L)
    got = uploader.get(f"/api/jobs/{ready_job}/posts").json()["shopee"]["link_ids"]
    assert got == [L["L9"], L["L2"], L["L1"]]
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/abc", ["L1", "L9"], L)
    got = uploader.get(f"/api/jobs/{ready_job}/posts").json()["shopee"]["link_ids"]
    assert got == [L["L1"], L["L9"]]
