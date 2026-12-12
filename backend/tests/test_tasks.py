"""Link tasks: the owner turns seller links into video targets; talents and uploaders see the
tasks of the accounts they hold, and the progress counts reported videos by itself."""
# ruff: noqa: E501, F811

import time

import pytest

from app import accounts, db, scope, tasks, users
from tests.test_posts import L, login, media  # noqa: F401

pytestmark = pytest.mark.real_auth


@pytest.fixture
def acc(media):
    return accounts.create_account("Akun 1", "akun1")["id"], accounts.create_account("Akun 2", "akun2")["id"]


def _job(jid, account):
    db.insert_job(id=jid, video=f"{jid}.mp4", status="done", ready=1.0, thumbnails=["x.jpg"],
                  account_id=account)


def _report(jid, platform, link_ids, at, account, not_ok=False):
    with db.conn() as c:
        pid = c.execute(
            "INSERT INTO posts (job_id, platform, video_url, reported_by, reported_at, account_id, not_ok) "
            "VALUES (?,?,?,?,?,?,?)", (jid, platform, "u", "x", at, account, int(not_ok))).lastrowid
        c.executemany("INSERT INTO post_links (post_id, link_id) VALUES (?,?)", [(pid, x) for x in link_ids])
    return pid


def _make(owner, link_ids, target=3, account_id=None, note=""):
    r = owner.post("/api/tasks", json={"link_ids": link_ids, "target": target, "account_id": account_id, "note": note})
    assert r.status_code == 200, r.text
    return r.json()


def _one(c, tid, q="?done=1"):
    return next(t for t in c.get(f"/api/tasks{q}").json() if t["id"] == tid)


def test_progress_counts_distinct_videos_since_created(login, L, acc):
    owner = login("akhoz")
    a1, _ = acc
    _job("j0", a1)
    _report("j0", "shopee", [L["L1"]], time.time() - 60, a1)  # before the task: not counted
    t = _make(owner, [L["L1"]], target=3)[0]
    _job("j1", a1)
    _report("j1", "shopee", [L["L1"]], time.time() + 1, a1)
    _report("j1", "tiktok", [L["L1"]], time.time() + 1, a1)  # same video on two platforms: once
    _job("j2", a1)
    _report("j2", "tiktok", [], time.time() + 1, a1, not_ok=True)
    got = _one(owner, t["id"])
    assert got["progress"] == 1 and got["done"] is False
    assert got["link"]["url"].endswith("/101") and got["product"]["name"] == "Vest"


def test_account_task_counts_only_that_account(login, L, acc):
    owner = login("akhoz")
    a1, a2 = acc
    one = _make(owner, [L["L1"]], account_id=a1)[0]
    every = _make(owner, [L["L1"]], account_id=None)[0]
    assert one["id"] != every["id"]  # all-accounts and one-account tasks stay apart
    _job("j1", a1)
    _report("j1", "shopee", [L["L1"]], time.time() + 1, a1)
    _job("j2", a2)
    _report("j2", "shopee", [L["L1"]], time.time() + 1, a2)
    assert _one(owner, one["id"])["progress"] == 1
    assert _one(owner, every["id"])["progress"] == 2
    assert _one(owner, one["id"])["account_name"] == "Akun 1"


def test_done_latches_and_raising_target_reopens(login, L, acc):
    owner = login("akhoz")
    a1, _ = acc
    t = _make(owner, [L["L1"]], target=1)[0]
    _job("j1", a1)
    pid = _report("j1", "shopee", [L["L1"]], time.time() + 1, a1)
    got = _one(owner, t["id"])
    assert got["done"] is True and got["closed_at"]
    with db.conn() as c:
        c.execute("DELETE FROM post_links WHERE post_id=?", (pid,))  # the link taken off the report
    got = _one(owner, t["id"])
    assert got["done"] is True and got["progress"] == 0
    r = owner.patch(f"/api/tasks/{t['id']}", json={"target": 2})
    assert r.status_code == 200 and r.json()["done"] is False and r.json()["closed_at"] is None


def test_make_again_updates_open_task(login, L, acc):
    owner = login("akhoz")
    a1, _ = acc
    first = _make(owner, [L["L1"], L["L2"]], target=3, account_id=a1)
    again = _make(owner, [L["L1"]], target=5, account_id=a1, note="dorong")
    assert again[0]["id"] == first[0]["id"] and again[0]["target"] == 5 and again[0]["note"] == "dorong"
    assert len(owner.get("/api/tasks").json()) == 2


def test_member_sees_held_and_all_accounts_open_only(login, L, acc):
    a1, a2 = acc
    owner = login("akhoz")
    rina = login("rina")  # logging in hands out every account; narrow after
    scope.set_accounts(users.find_username("rina")["id"], [a1])
    mine = _make(owner, [L["L1"]], account_id=a1)[0]
    other = _make(owner, [L["L2"]], account_id=a2)[0]
    every = _make(owner, [L["L9"]], account_id=None)[0]
    done = _make(owner, [L["L3"]], account_id=a1, target=1)[0]
    _job("j1", a1)
    _report("j1", "tiktok", [L["L3"]], time.time() + 1, a1)
    seen = {t["id"] for t in rina.get("/api/tasks?done=1").json()}
    assert seen == {mine["id"], every["id"]}
    assert other["id"] not in seen and done["id"] not in seen
    assert {t["id"] for t in rina.get(f"/api/tasks?account={a1}").json()} == {mine["id"], every["id"]}


def test_member_without_accounts_sees_all_accounts_tasks(login, L, acc):
    owner = login("akhoz")
    rina = login("rina")
    scope.set_accounts(users.find_username("rina")["id"], [])
    every = _make(owner, [L["L1"]], account_id=None)[0]
    assert [t["id"] for t in rina.get("/api/tasks").json()] == [every["id"]]


def test_talent_sees_tasks_admin_does_not(login, L, acc):
    owner = login("akhoz")
    users.create_user("tia", "rahasia123", "talent")
    users.create_user("ida", "rahasia123", "admin")
    t = _make(owner, [L["L1"]])[0]
    tia = login("tia")
    assert [x["id"] for x in tia.get("/api/tasks").json()] == [t["id"]]
    assert login("ida").get("/api/tasks").status_code == 403


def test_member_cannot_write(login, L, acc):
    owner = login("akhoz")
    t = _make(owner, [L["L1"]])[0]
    rina = login("rina")
    assert rina.post("/api/tasks", json={"link_ids": [L["L1"]], "target": 3}).status_code == 403
    assert rina.patch(f"/api/tasks/{t['id']}", json={"target": 9}).status_code == 403
    assert rina.delete(f"/api/tasks/{t['id']}").status_code == 403
    assert owner.delete(f"/api/tasks/{t['id']}").status_code == 200
    assert owner.get("/api/tasks?done=1").json() == []


def test_deleted_link_owner_only(login, L, acc):
    owner = login("akhoz")
    rina = login("rina")
    t = _make(owner, [L["L2"]])[0]
    assert owner.delete(f"/api/links/{L['L2']}").status_code == 200
    got = _one(owner, t["id"])
    assert got["link"] is None and got["product_name"] == "Vest"
    assert rina.get("/api/tasks").json() == []


def test_bad_input(login, L, acc):
    owner = login("akhoz")
    for body, code in [({"link_ids": [L["L1"]], "target": 0}, "task_target"),
                       ({"link_ids": ["L9999"], "target": 3}, "task_link"),
                       ({"link_ids": [L["L1"]], "target": 3, "account_id": "A999"}, "task_account"),
                       ({"link_ids": [], "target": 3}, "task_link")]:
        r = owner.post("/api/tasks", json=body)
        assert r.status_code == 400 and r.json()["code"] == code, body
    assert owner.get("/api/tasks?done=1").json() == []
    assert owner.patch("/api/tasks/T9999", json={"target": 2}).status_code == 404


def test_open_for_links(login, L, acc):
    owner = login("akhoz")
    a1, _ = acc
    one = _make(owner, [L["L1"]], account_id=a1)[0]
    every = _make(owner, [L["L1"], L["L2"]])
    got = tasks.open_for_links(a1)
    assert got[L["L1"]]["id"] == one["id"] and got[L["L2"]]["id"] == every[1]["id"]
    assert tasks.open_for_links(None)[L["L1"]]["id"] == every[0]["id"]


def test_turned_off_link_no_new_task_and_hidden_from_members(login, L, acc):
    owner = login("akhoz")
    rina = login("rina")
    r = owner.post("/api/tasks", json={"link_ids": [L["L4"]], "target": 3})  # L4 is off
    assert r.status_code == 400 and r.json()["code"] == "task_link"
    t = _make(owner, [L["L1"]])[0]
    assert owner.patch(f"/api/links/{L['L1']}", json={"active": False}).status_code == 200
    assert rina.get("/api/tasks").json() == []
    got = _one(owner, t["id"])
    assert got["link"]["active"] is False
