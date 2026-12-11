"""Dashboard day view: stages now and at a past moment, totals, per day and per product."""

import json
import time
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app import accounts, daybook, db, scope, users
from app.main import app
from app.scope import Scope

pytestmark = pytest.mark.real_auth

ALL = Scope(True, frozenset(), True)
D = datetime(2026, 12, 10).timestamp()  # local midnight
T = D + 86400
H = 3600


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
    assert r.status_code == 200
    return c


def job(jid, status="done", finished=None, ready=None, created=None, product="P0001",
        account=None, thumbs=None):
    db.insert_job(id=jid, video=f"{jid}.mp4", status=status, product_id=product,
                  product_name=f"Name {product}" if product else None,
                  created=created if created is not None else D - 5 * 86400, account_id=account)
    with db.conn() as c:
        n = (1 if ready is not None else 0) if thumbs is None else thumbs
        c.execute("UPDATE jobs SET finished=?, ready=?, updated=?, thumbnails=? WHERE id=?",
                  (finished, ready, finished or D, json.dumps(["t.jpg"] * n), jid))


def post(jid, platform, at, not_ok=0):
    q = ("INSERT INTO posts (job_id, platform, video_url, reported_by, reported_at, not_ok) "
         "VALUES (?,?,?,?,?,?)")
    with db.conn() as c:
        c.execute(q, (jid, platform, "https://x", "u", at, not_ok))


@pytest.fixture
def seven(media):
    job("j1", "queued")
    job("j2", "failed", finished=D + H)
    job("j3", finished=D + 2 * H)
    job("j4", finished=D + 3 * H, ready=D + 4 * H)
    job("j5", finished=D + 3 * H, ready=D + 4 * H)
    post("j5", "shopee", D + 5 * H)
    job("j6", finished=D + 3 * H, ready=D + 4 * H)
    post("j6", "tiktok", D + 5 * H, not_ok=1)
    job("j7", finished=D + 3 * H, ready=D + 4 * H)
    post("j7", "shopee", D + 5 * H)
    post("j7", "tiktok", D + 6 * H)


def test_stages_now_buckets_one_job_each(seven):
    assert daybook.stages_now(ALL, None) == {
        "new_takes": 0, "editing": 1, "to_review": 1, "failed": 1,
        "ready": 1, "shopee_only": 1, "tiktok_only": 1, "both": 1}


def test_totals_skip_tiktok_not_ok(seven):
    t = daybook.totals(D, T, ALL, None)
    assert t["shopee"] == 2 and t["tiktok"] == 1  # j5, j7 shopee; j7 tiktok; j6 not_ok skipped
    assert t["edited"] == 5 and t["marked_ready"] == 4


def test_stages_at_rebuilds_the_end_of_a_past_day(media):
    job("a", finished=D + 12 * H, ready=T + H)
    assert daybook.stages_at(T, ALL, None)["to_review"] == 1
    assert daybook.stages_at(T, ALL, None)["ready"] == 0


def test_post_after_the_moment_is_not_counted_then(media):
    job("a", finished=D + 12 * H, ready=D + 13 * H)
    post("a", "shopee", D + 2 * 86400)
    assert daybook.stages_at(T, ALL, None)["ready"] == 1
    assert daybook.stages_now(ALL, None)["shopee_only"] == 1


def test_by_product_rows_and_videos(media):
    job("j1", finished=D + H)
    job("j2", finished=D + 2 * H)
    job("j3", finished=D + 3 * H, product="P0002")
    job("old", finished=D - H)
    rows = daybook.by_product(D, T, ALL, None)
    assert rows[0]["product_id"] == "P0001" and rows[0]["edited"] == 2
    assert [v["id"] for v in rows[0]["videos"]] == ["j2", "j1"]
    assert rows[0]["videos"][0]["upload_state"] == "ready"
    assert [r["product_id"] for r in rows] == ["P0001", "P0002"]


def test_per_day_has_14_days_ending_on_the_last_day(media):
    job("a", finished=D + H)
    days = daybook.per_day(T, ALL, None)
    assert len(days) == 14 and days[-1]["day"] == "2026-12-10" and days[-1]["edited"] == 1
    assert days[0]["day"] == "2026-11-27"


def test_route_respects_account(owner_client):
    a = accounts.create_account("Akun A", "akuna")["id"]
    b = accounts.create_account("Akun B", "akunb")["id"]
    job("ja", finished=D + H, account=a)
    job("jb", finished=D + H, account=b)
    r = owner_client.get(f"/api/daybook?from={D}&to={T}&account={a}")
    assert r.status_code == 200 and r.json()["totals"]["edited"] == 1
    assert owner_client.get(f"/api/daybook?from={D}&to={T}").json()["totals"]["edited"] == 2


def test_then_is_null_for_a_range_ending_in_the_future(owner_client):
    r = owner_client.get(f"/api/daybook?from={int(time.time()) - 60}&to={int(time.time()) + 3600}")
    assert r.json()["then"] is None


def test_bad_range_is_rejected(owner_client):
    assert owner_client.get(f"/api/daybook?from={T}&to={D}").status_code == 400
    assert owner_client.get(f"/api/daybook?from={D}&to={D + 94 * 86400}").status_code == 400


def test_empty_day_is_all_zero(media):
    b = daybook.daybook(D - 30 * 86400, D - 29 * 86400, ALL, None)
    assert b["totals"] == {"edited": 0, "marked_ready": 0, "shopee": 0, "tiktok": 0}
    assert b["products"] == []


def test_non_owner_scope_counts_only_its_account(media):
    a = accounts.create_account("Akun A", "akuna")["id"]
    b = accounts.create_account("Akun B", "akunb")["id"]
    job("ja", finished=D + H, account=a)
    job("jb", finished=D + H, account=b)
    only_a = Scope(False, frozenset({a}), False)
    assert daybook.totals(D, T, only_a, None)["edited"] == 1
    assert daybook.stages_now(only_a, None)["to_review"] == 1
    assert [r["edited"] for r in daybook.by_product(D, T, only_a, None)] == [1]


def test_multi_day_range_and_then_at_its_end(media):
    start = D - 30 * 86400  # a past range, so `then` exists
    for i in range(7):
        job(f"d{i}", finished=start + i * 86400 + H, created=start - 86400)
    end = start + 7 * 86400
    b = daybook.daybook(start, end, ALL, None)
    assert b["totals"]["edited"] == 7
    assert b["then"]["to_review"] == 7
    assert [d["edited"] for d in b["days"][-7:]] == [1] * 7


def test_talent_sees_only_own_takes(media):
    users.create_user("akhoz", "rahasia123", "owner")
    t = users.create_user("tia", "rahasia123", "talent")
    aid = accounts.create_account("Akun T", "akunt")["id"]
    scope.set_accounts(t["id"], [aid])
    with db.conn() as c:
        c.execute("INSERT INTO takes (name, uploaded_by, at) VALUES (?,?,?)",
                  ("mine.mp4", t["id"], D))
    db.insert_job(id="mine", video="mine.mp4", status="done", created=D - 86400,
                  product_id="P0001", account_id=aid)
    db.insert_job(id="other", video="other.mp4", status="done", created=D - 86400,
                  product_id="P0002", account_id=aid)
    with db.conn() as c:
        c.execute("UPDATE jobs SET finished=? ", (D + H,))
    c = TestClient(app)
    r = c.post("/api/login", json={"username": "tia", "password": "rahasia123"})
    assert r.status_code == 200
    j = c.get(f"/api/daybook?from={D}&to={T}").json()
    assert j["totals"]["edited"] == 1 and j["now"]["to_review"] == 1
    assert [p["product_id"] for p in j["products"]] == ["P0001"]


def test_non_finite_range_is_rejected(owner_client):
    assert owner_client.get(f"/api/daybook?from=nan&to={T}").status_code == 400
    assert owner_client.get(f"/api/daybook?from={D}&to=inf").status_code == 400


def test_posted_stage_needs_done(media):
    job("rerun", "running", finished=D + H, ready=D + H)
    post("rerun", "shopee", D + 2 * H)
    job("broke", "failed", finished=D + H, ready=D + H)
    post("broke", "tiktok", D + 2 * H)
    job("fine", finished=D + H, ready=D + H)
    post("fine", "shopee", D + 2 * H)
    s = daybook.stages_now(ALL, None)
    assert (s["editing"], s["failed"], s["shopee_only"], s["tiktok_only"]) == (1, 1, 1, 0)


def test_ready_needs_thumbnails_like_the_upload_list(media):
    job("withcover", finished=D + H, ready=D + H)
    job("nocover", finished=D + H, ready=D + H, thumbs=0)
    s = daybook.stages_now(ALL, None)
    assert (s["ready"], s["to_review"]) == (1, 1)
