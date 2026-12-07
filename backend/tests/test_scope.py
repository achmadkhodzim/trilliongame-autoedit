import pytest

from app import accounts, db, scope, users


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    return tmp_path.resolve()


@pytest.fixture
def two(media):
    a1 = accounts.create_account("Satu", "satu")["id"]
    return a1, accounts.create_account("Dua", "dua")["id"]


def job(aid):
    return {"account_id": aid}


def test_owner_sees_everything(two):
    o = users.create_user("own", "rahasia123", "owner")
    s = scope.scope_of(o)
    assert s.all and scope.sees_job(s, job(None)) and scope.sees_job(s, job(two[1]))


def test_uploader_sees_only_held(two):
    u = users.create_user("up", "rahasia123", "uploader")
    scope.set_accounts(u["id"], [two[0]])
    s = scope.scope_of(u)
    assert scope.sees_job(s, job(two[0]))
    assert not scope.sees_job(s, job(two[1]))
    assert not scope.sees_job(s, job(None))


def test_admin_sees_no_account_only_with_an_account(two):
    a = users.create_user("ad", "rahasia123", "admin")
    scope.set_accounts(a["id"], [])
    assert not scope.sees_job(scope.scope_of(a), job(None))
    scope.set_accounts(a["id"], [two[0]])
    assert scope.sees_job(scope.scope_of(a), job(None))


def test_matches_account_values(two):
    a = users.create_user("ad", "rahasia123", "admin")
    scope.set_accounts(a["id"], [two[0]])
    s = scope.scope_of(a)
    j1, j0, j2 = job(two[0]), job(None), job(two[1])
    for q in (None, "all"):
        assert scope.matches(s, j1, q) and scope.matches(s, j0, q) and not scope.matches(s, j2, q)
    assert scope.matches(s, j0, "none") and not scope.matches(s, j1, "none")
    assert not any(scope.matches(s, j, two[1]) for j in (j1, j0, j2))
    assert scope.matches(s, j1, two[0]) and not scope.matches(s, j0, two[0])


def test_set_accounts_rejects_unknown(two):
    u = users.create_user("up", "rahasia123", "uploader")
    with pytest.raises(ValueError) as e:
        scope.set_accounts(u["id"], ["A9999"])
    assert e.value.code == "unknown_account"


def test_active_account_rules(two):
    u = users.create_user("up", "rahasia123", "uploader")
    scope.set_accounts(u["id"], [two[0]])
    assert scope.set_active(u, two[0]) == two[0]
    assert scope.active_account(u) == two[0]
    with pytest.raises(ValueError) as e:
        scope.set_active(u, two[1])
    assert e.value.code == "account_not_yours"
    accounts.update_account(two[0], active=False)
    with pytest.raises(ValueError) as e:
        scope.set_active(u, two[0])
    assert e.value.code == "account_not_yours"
    assert scope.active_account(u) is None
    assert scope.set_active(u, None) is None


def test_active_account_falls_back_when_revoked(two):
    u = users.create_user("up", "rahasia123", "uploader")
    scope.set_accounts(u["id"], [two[0]])
    scope.set_active(u, two[0])
    scope.set_accounts(u["id"], [two[1]])
    assert scope.active_account(u) is None


def test_one_time_grant(two):
    u1 = users.create_user("up1", "rahasia123", "uploader")
    db.set_setting("accounts_granted_v1", False)
    db.init()
    assert scope.accounts_of(u1["id"]) == sorted(two)
    u2 = users.create_user("up2", "rahasia123", "uploader")
    db.init()
    assert scope.accounts_of(u2["id"]) == []
