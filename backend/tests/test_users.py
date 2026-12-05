"""Members, passwords, sessions and API keys."""

import time

import pytest

from app import db, users


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    return tmp_path


def test_password_hash_roundtrip_and_salt():
    a, b = users.hash_password("rahasia123"), users.hash_password("rahasia123")
    assert a != b and a.startswith("scrypt$16384$8$1$")
    assert users.check_password("rahasia123", a) and not users.check_password("rahasia124", a)


def test_create_user_rules(media):
    u = users.create_user("Rina", "rahasia123", "uploader")
    assert (u["id"], u["username"], u["role"], u["active"]) == ("U0001", "Rina", "uploader", True)
    assert "password_hash" not in u
    for bad in (("rina", "rahasia123", "uploader"), ("x", "short", "talent"),
                ("y", "rahasia123", "boss"), (" ", "rahasia123", "admin")):
        with pytest.raises(ValueError):
            users.create_user(*bad)


def test_authenticate(media):
    u = users.create_user("rina", "rahasia123", "talent")
    assert users.authenticate("RINA", "rahasia123")["id"] == u["id"]
    assert users.authenticate("rina", "wrong-pass") is None
    assert users.authenticate("nobody", "rahasia123") is None
    users.update_user(u["id"], active=False)
    assert users.authenticate("rina", "rahasia123") is None


def test_sessions_expire_and_end(media, monkeypatch):
    u = users.create_user("rina", "rahasia123", "uploader")
    tok = users.new_session(u["id"])
    assert users.user_for_session(tok)["id"] == u["id"]
    now = time.time()
    monkeypatch.setattr(users.time, "time", lambda: now + 31 * 86400)
    assert users.user_for_session(tok) is None
    monkeypatch.setattr(users.time, "time", lambda: now)
    tok2 = users.new_session(u["id"])
    users.end_session(tok2)
    assert users.user_for_session(tok2) is None


def test_session_slides_at_most_every_ten_minutes(media, monkeypatch):
    u = users.create_user("rina", "rahasia123", "uploader")
    tok = users.new_session(u["id"])
    now = time.time()

    def expires():
        with db.conn() as c:
            return c.execute("SELECT expires FROM sessions").fetchone()[0]

    first = expires()
    monkeypatch.setattr(users.time, "time", lambda: now + 60)
    users.user_for_session(tok)
    assert expires() == first
    monkeypatch.setattr(users.time, "time", lambda: now + 700)
    users.user_for_session(tok)
    assert expires() == pytest.approx(now + 700 + 30 * 86400)


def test_new_password_or_deactivation_ends_sessions_and_keys(media):
    u = users.create_user("rina", "rahasia123", "admin")
    tok, key = users.new_session(u["id"]), users.new_api_key(u["id"])
    users.update_user(u["id"], password="baru12345")
    assert users.user_for_session(tok) is None and users.user_for_api_key(key) is None
    assert users.authenticate("rina", "baru12345")
    tok, key = users.new_session(u["id"]), users.new_api_key(u["id"])
    users.update_user(u["id"], active=False)
    assert users.user_for_session(tok) is None and users.user_for_api_key(key) is None


def test_keep_one_active_owner(media):
    o = users.create_user("akhoz", "rahasia123", "owner")
    for change in ({"active": False}, {"role": "admin"}):
        with pytest.raises(ValueError, match="Keep at least one active owner"):
            users.update_user(o["id"], **change)
    assert users.get_user(o["id"])["role"] == "owner"
    o2 = users.create_user("budi", "rahasia123", "owner")
    users.update_user(o["id"], role="admin")  # fine: another owner remains
    with pytest.raises(ValueError, match="Keep at least one active owner"):
        users.update_user(o2["id"], active=False)
    users.update_user(o2["id"], role="owner", display_name="Budi")  # unchanged role is fine


def test_has_api_key(media):
    u = users.create_user("ana", "rahasia123", "admin")
    assert users.has_api_key(u["id"]) is False
    users.new_api_key(u["id"])
    assert users.has_api_key(u["id"]) is True
    users.revoke_api_key(u["id"])
    assert users.has_api_key(u["id"]) is False


def test_api_key_replaced_and_revoked(media):
    u = users.create_user("ana", "rahasia123", "admin")
    k1 = users.new_api_key(u["id"])
    k2 = users.new_api_key(u["id"])
    assert k2.startswith("aea_") and users.user_for_api_key(k1) is None
    assert users.user_for_api_key(k2)["id"] == u["id"]
    users.revoke_api_key(u["id"])
    assert users.user_for_api_key(k2) is None


def test_takes(media):
    u = users.create_user("rina", "rahasia123", "uploader")
    users.record_take("a.mp4", u["id"])
    assert users.takes_of(u["id"]) == {"a.mp4"}


def test_create_owner_command(media, monkeypatch, capsys):
    pw = iter(["rahasia123", "rahasia123"])
    monkeypatch.setattr(users.getpass, "getpass", lambda prompt="": next(pw))
    assert users.main(["create-owner", "akhoz"]) == 0
    assert users.find_username("akhoz")["role"] == "owner"
    assert "Owner akhoz created." in capsys.readouterr().out


def test_create_owner_refuses_mismatch(media, monkeypatch):
    pw = iter(["rahasia123", "rahasia124"])
    monkeypatch.setattr(users.getpass, "getpass", lambda prompt="": next(pw))
    assert users.main(["create-owner", "akhoz"]) == 1
    assert users.find_username("akhoz") is None


def test_demotion_revokes_api_key_and_key_needs_admin_role(media):
    users.create_user("akhoz", "rahasia123", "owner")
    u = users.create_user("ana", "rahasia123", "admin")
    key = users.new_api_key(u["id"])
    users.update_user(u["id"], role="owner")
    assert users.user_for_api_key(key)["id"] == u["id"]
    users.update_user(u["id"], role="talent")
    assert users.has_api_key(u["id"]) is False and users.user_for_api_key(key) is None
    key = users.new_api_key(u["id"])  # stale key for a non-admin role is still refused
    assert users.user_for_api_key(key) is None


def test_has_active_owner(media):
    assert not users.has_active_owner()
    users.create_user("adm", "rahasia123", "admin")
    assert not users.has_active_owner()
    o = users.create_user("boss", "rahasia123", "owner")
    assert users.has_active_owner()
    users.create_user("boss2", "rahasia123", "owner")
    users.update_user(o["id"], active=False)
    assert users.has_active_owner()
    with db.conn() as c:
        c.execute("UPDATE users SET active=0 WHERE role='owner'")
    assert not users.has_active_owner()
