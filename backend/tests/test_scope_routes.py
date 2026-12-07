"""Account scope on the routes: other accounts' videos are 404, /api/me carries the accounts,
the owner hands accounts to members, and a video moves only to an account the mover holds."""
# ruff: noqa: E501, F811

import pytest

from app import accounts, db, scope, users
from tests.test_posts import L, login, media, ready_job  # noqa: F401

pytestmark = pytest.mark.real_auth


def _uid(name):
    return users.find_username(name)["id"]


@pytest.fixture
def two(media):
    return accounts.create_account("Akun 1", "akun1"), accounts.create_account("Akun 2", "akun2")


def test_other_account_job_is_404_everywhere(login, ready_job):
    a1 = db.get_job(ready_job)["account_id"]
    a2 = accounts.create_account("Akun 3", "akun3")["id"]
    c = login("rina")  # logging in first: the shared fixture hands out every account
    scope.set_accounts(_uid("rina"), [a2])
    for p in ("", "/video", "/thumb/0", "/posts"):
        r = c.get(f"/api/jobs/{ready_job}{p}")
        assert r.status_code == 404 and r.json()["code"] == "job_not_found", p
    assert a1 != a2
    assert login("akhoz").get(f"/api/jobs/{ready_job}").status_code == 200


def test_no_account_job_hidden_from_uploader_shown_to_admin(login, ready_job):
    a1 = db.get_job(ready_job)["account_id"]
    db.update_job(ready_job, account_id=None)
    users.create_user("ida", "rahasia123", "admin")
    rina, ida = login("rina"), login("ida")  # log in first: the shared fixture hands out every account
    scope.set_accounts(_uid("rina"), [a1])
    scope.set_accounts(_uid("ida"), [a1])
    r = rina.get(f"/api/jobs/{ready_job}")
    assert r.status_code == 404 and r.json()["code"] == "job_not_found"
    r = ida.get(f"/api/jobs/{ready_job}/thumb/0")  # admins may open thumbnails
    assert r.json().get("code") != "job_not_found"


def test_me_carries_accounts_and_active(login, two):
    a1, a2 = two
    c = login("rina")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    me = c.get("/api/me").json()
    assert [a["id"] for a in me["accounts"]] == [a1["id"]]
    assert me["active_account"] is None and me["sees_no_account"] is False
    r = c.put("/api/me/active-account", json={"account_id": a1["id"]})
    assert r.status_code == 200 and r.json()["active_account"] == a1["id"]
    assert c.get("/api/me").json()["active_account"] == a1["id"]
    r = c.put("/api/me/active-account", json={"account_id": a2["id"]})
    assert r.status_code == 400 and r.json()["code"] == "account_not_yours"


def test_owner_assigns_accounts(login, two):
    a1, a2 = two
    o, u = login("akhoz"), login("rina")
    uid = _uid("rina")
    r = o.patch(f"/api/users/{uid}", json={"account_ids": [a1["id"], a2["id"]]})
    assert r.status_code == 200
    row = next(x for x in o.get("/api/users").json() if x["id"] == uid)
    assert row["account_ids"] == sorted([a1["id"], a2["id"]])
    r = o.patch(f"/api/users/{uid}", json={"account_ids": ["nope"]})
    assert r.status_code == 400 and r.json()["code"] == "unknown_account"
    assert u.patch(f"/api/users/{uid}", json={"account_ids": []}).status_code == 403


def test_admin_moves_only_to_held_accounts(login, ready_job):
    a1 = db.get_job(ready_job)["account_id"]
    a2 = accounts.create_account("Akun 3", "akun3")["id"]
    db.update_job(ready_job, account_id=None)
    users.create_user("ida", "rahasia123", "admin")
    c = login("ida")
    scope.set_accounts(_uid("ida"), [a1])
    url = f"/api/jobs/{ready_job}/account"
    r = c.put(url, json={"account_id": a2})
    assert r.status_code == 400 and r.json()["code"] == "account_not_yours"
    r = c.put(url, json={"account_id": None})
    assert r.status_code == 400 and r.json()["code"] == "account_not_yours"
    assert c.put(url, json={"account_id": a1}).status_code == 200
    assert login("akhoz").put(url, json={"account_id": None}).status_code == 200
