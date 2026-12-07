"""Link counts from posted videos, and the Upload list."""
# ruff: noqa: E501, E702, F811

import pytest

from app import accounts, db, users
from tests.test_posts import L, _put, grant_all, login, media, owner, ready_job, uploader  # noqa: F401

pytestmark = pytest.mark.real_auth


@pytest.fixture
def ready_job2(media, L):
    a = accounts.list_accounts()[0]
    db.insert_job(id="r2", video="take2.mp4", status="done", ready=2.0, thumbnails=["y.jpg"],
                  account_id=a["id"], product_id=L["P"], product_name="Vest")
    return "r2"


@pytest.fixture
def account2(media):
    return accounts.create_account("Akun 2", "akun2")["id"]


def test_counts_only_posted_videos(uploader, ready_job, ready_job2, L):
    uploader.post(f"/api/jobs/{ready_job}/download"); uploader.get(f"/api/jobs/{ready_job}/download-file")
    _put(uploader, ready_job2, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    p = next(p for p in uploader.get("/api/products").json() if p["id"] == L["P"])
    links = {lk["id"]: lk for lk in p["links"]}
    assert (links[L["L1"]]["posts"], links[L["L2"]]["posts"]) == (1, 0)
    assert links[L["L1"]]["last_post"] and links[L["L2"]]["last_post"] is None


def test_upload_list_states_and_filters(uploader, ready_job, ready_job2, account2, L):
    grant_all()  # account2 was made after the login
    _put(uploader, ready_job, "tiktok", "https://vt.tiktok.com/ZS1/", [], L)
    rows = {v["id"]: v["state"] for v in uploader.get("/api/upload").json()["videos"]}
    assert rows == {ready_job: "tiktok", ready_job2: "ready"}
    assert [v["id"] for v in uploader.get("/api/upload?state=ready").json()["videos"]] == [ready_job2]
    assert uploader.get(f"/api/upload?account={account2}").json()["videos"] == []
    assert uploader.get("/api/upload?state=bogus").status_code == 422
    body = uploader.get("/api/upload").json()
    assert body["limits"]["shopee"] == 6 and len(body["accounts"]) == 2
    v = next(v for v in body["videos"] if v["id"] == ready_job)
    assert v["ready"] is True and v["has_cover"] is True and v["account_name"] == "Akun 1"
    assert v["status"] == "done" and v["download_name"].endswith(".mp4")
    assert v["downloads"] == {"count": 0, "last_by": None, "last_at": None}


def test_download_summary(uploader, ready_job, ready_job2):
    from app import posts
    uid = users.find_username("rina")["id"]
    posts.record_download(ready_job, uid, "a.mp4")
    posts.record_download(ready_job, uid, "b.mp4")
    v = next(v for v in uploader.get("/api/upload").json()["videos"] if v["id"] == ready_job)
    assert v["downloads"]["count"] == 2 and v["downloads"]["last_by"] and v["downloads"]["last_at"]


def test_posted_video_stays_after_rerun_clears_ready(uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", [], L)
    db.update_job(ready_job, ready=None, status="queued")
    v = {v["id"]: v for v in uploader.get("/api/upload").json()["videos"]}[ready_job]
    assert v["state"] == "shopee" and v["posts"]["shopee"]["video_url"].endswith("/a")
    assert v["ready"] is False and v["status"] == "queued"  # so Download waits for the edit


def test_unready_unposted_job_not_listed_and_no_account_listed(owner, ready_job, media):  # videos without an account are the owner's
    db.insert_job(id="q1", video="q.mp4", status="queued")
    db.insert_job(id="n1", video="n.mp4", status="done", ready=3.0, thumbnails=["z.jpg"])
    rows = {v["id"]: v for v in owner.get("/api/upload").json()["videos"]}
    assert "q1" not in rows and rows["n1"]["account_id"] is None and rows["n1"]["account_name"] is None


def test_upload_list_is_owner_and_uploader_only(owner, uploader, media):
    users.create_user("adm", "rahasia123", "admin")
    users.create_user("tal", "rahasia123", "talent")
    from fastapi.testclient import TestClient

    from app.main import app
    assert owner.get("/api/upload").status_code == 200
    for u in ("adm", "tal"):
        c = TestClient(app)
        assert c.post("/api/login", json={"username": u, "password": "rahasia123"}).status_code == 200
        assert c.get("/api/upload").status_code == 403


def test_last_downloader_name_falls_back_to_username(uploader, ready_job, ready_job2, login):
    from app import posts
    named = users.create_user("budi", "rahasia123", "uploader", display_name="Budi Santoso")
    bare = users.find_username("sari")
    posts.record_download(ready_job, named["id"], "a.mp4")
    posts.record_download(ready_job2, bare["id"], "b.mp4")
    rows = {v["id"]: v for v in uploader.get("/api/upload").json()["videos"]}
    assert rows[ready_job]["downloads"]["last_by"] == "Budi Santoso"
    assert rows[ready_job2]["downloads"]["last_by"] == "sari"
    assert posts.downloads_of(ready_job2)[0]["display_name"] == "sari"


def test_photo_upload_answer_carries_link_counts(owner, ready_job, L, media):
    _put(owner, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    r = owner.post(f"/api/products/{L['P']}/photo", files={"file": ("p.jpg", b"x", "image/jpeg")})
    assert r.status_code == 200
    links = {lk["id"]: lk for lk in r.json()["links"]}
    assert links[L["L1"]]["posts"] == 1 and links[L["L2"]]["posts"] == 0


def test_upload_rows_carry_cover_and_details(uploader, ready_job):
    import json

    from app.config import work_dir
    d = work_dir() / ready_job
    d.mkdir(parents=True, exist_ok=True)
    (d / "cover.json").write_text(json.dumps({"title": "RIDER VEST", "tagline": "anti angin"}), encoding="utf-8")
    db.update_job(ready_job, chosen_thumb=0)
    v = {v["id"]: v for v in uploader.get("/api/upload").json()["videos"]}[ready_job]
    assert v["video_name"] == "take.mp4" and v["n_thumbs"] == 1 and v["chosen_thumb"] == 0
    assert v["ready_at"] == 1.0 and v["updated"] and "created" in v
    assert v["cover"] == {"title": "RIDER VEST", "tagline": "anti angin"}
    assert "stats" in v


def test_reports_keep_their_account_and_links_count_per_account(uploader, ready_job, ready_job2, account2, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    db.update_job(ready_job2, account_id=account2)
    grant_all()
    _put(uploader, ready_job2, "shopee", "https://shopee.co.id/video/b", ["L1", "L2"], L)
    first = accounts.list_accounts()[0]
    p = next(p for p in uploader.get("/api/products").json() if p["id"] == L["P"])
    links = {lk["id"]: lk for lk in p["links"]}
    assert links[L["L1"]]["posts"] == 2
    assert sorted((a["name"], a["n"]) for a in links[L["L1"]]["by_account"]) == [("Akun 1", 1), ("Akun 2", 1)]
    assert [(a["account_id"], a["n"]) for a in links[L["L2"]]["by_account"]] == [(account2, 1)]
    assert links[L["L2"]]["by_account"][0]["name"] == "Akun 2"
    # the report keeps the account it was posted from, even after the video's account changes
    with db.conn() as c:
        c.execute("UPDATE jobs SET account_id=? WHERE id=?", (account2, ready_job))
    from app import posts
    rep = posts.get_posts(ready_job)["shopee"]
    assert rep["account_id"] == first["id"] and rep["account_name"] == first["name"]


def test_old_reports_get_the_video_account(uploader, ready_job, L):
    _put(uploader, ready_job, "shopee", "https://shopee.co.id/video/a", ["L1"], L)
    with db.conn() as c:
        c.execute("UPDATE posts SET account_id=NULL")
    db.init()
    from app import posts
    assert posts.get_posts(ready_job)["shopee"]["account_id"] == accounts.list_accounts()[0]["id"]
