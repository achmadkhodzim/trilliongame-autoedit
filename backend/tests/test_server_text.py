"""Text the server sends to the dashboard carries a stable kind/code plus params, so each
person reads it in their own language; the English text stays as the fallback."""
# ruff: noqa: E501

import ast
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import db, errors, events, note_reader, posts, users
from app.main import app

APP = Path(__file__).resolve().parents[1] / "app"


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    return tmp_path


# ---------- events ----------

def test_event_carries_kind_and_params(media):
    events.emit("success", "Cover title ready", "Rider Vest — pick one", "/products",
                "title_ready", {"name": "Rider Vest"})
    (e,) = events.recent()
    assert e["kind"] == "title_ready" and e["params"] == {"name": "Rider Vest"}
    assert e["title"] == "Cover title ready" and e["body"] == "Rider Vest — pick one"
    feed = events.since(0)
    assert feed["events"][0]["kind"] == "title_ready"
    assert feed["events"][0]["params"] == {"name": "Rider Vest"}


def test_event_without_kind_reads_back_with_empty_params(media):
    events.emit("info", "Something", "plain")
    (e,) = events.recent()
    assert e["kind"] is None and e["params"] == {}


def test_unknown_kind_is_refused(media):
    with pytest.raises(ValueError):
        events.emit("info", "x", kind="nope")


@pytest.mark.parametrize(("status", "error", "kind", "params"), [
    ("done", None, "edit_done", {"label": "IMG_1 · Rider Vest"}),
    ("failed", "Traceback\nRuntimeError: out of memory", "edit_failed",
     {"label": "IMG_1 · Rider Vest", "error": "RuntimeError: out of memory"}),
    ("failed", None, "edit_failed", {"label": "IMG_1 · Rider Vest", "error": ""}),
    ("needs_product", None, "needs_product", {"label": "IMG_1 · Rider Vest"}),
])
def test_job_events(media, status, error, kind, params):
    events.job_event({"id": "j1", "video": "C:/in/IMG_1.mp4", "product_name": "Rider Vest",
                      "status": status, "error": error})
    (e,) = events.recent()
    assert e["kind"] == kind and e["params"] == params
    assert e["link"] == "/jobs/j1" and e["body"].startswith("IMG_1 · Rider Vest")


def test_redo_note_events(media, monkeypatch):
    monkeypatch.setattr(note_reader.worker, "work_dir", lambda: media / "work")
    db.insert_job(id="j1", video="IMG_1.mp4", status="done")
    note_reader._done("j1", "model timed out")
    note_reader._done("j1", None)  # no note_fixes.json: count unknown
    (ok, failed) = events.recent()
    assert failed["kind"] == "note_failed" and failed["params"] == {"label": "IMG_1", "error": "model timed out"}
    assert ok["kind"] == "note_read" and ok["params"] == {"label": "IMG_1", "fixes": -1}


def test_test_notification_has_a_kind(media):
    assert TestClient(app).post("/api/events/test").json() == {"ok": True}
    (e,) = TestClient(app).get("/api/events/recent").json()
    assert e["kind"] == "test" and e["params"] == {}


def test_every_emit_names_a_known_kind_with_its_params():
    """Each events.emit(...) in the app passes a kind from events.KINDS and exactly its params."""
    seen = set()
    for f in APP.glob("*.py"):
        for node in ast.walk(ast.parse(f.read_text(encoding="utf-8"))):
            if not (isinstance(node, ast.Call) and getattr(node.func, "attr", getattr(node.func, "id", None)) == "emit"):
                continue
            args = list(node.args) + [None] * 6
            kw = {k.arg: k.value for k in node.keywords}
            kind, params = kw.get("kind", args[4]), kw.get("params", args[5])
            assert isinstance(kind, ast.Constant), f"{f.name}:{node.lineno} emit without a kind"
            assert kind.value in events.KINDS, f"{f.name}:{node.lineno} unknown kind {kind.value}"
            keys = set() if params is None else {k.value for k in params.keys}
            assert keys == set(events.KINDS[kind.value]), f"{f.name}:{node.lineno} params {keys}"
            seen.add(kind.value)
    assert seen == set(events.KINDS)


def test_old_events_table_gets_the_new_columns(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    path = db.db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(path) as c:
        c.execute("CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, t REAL NOT NULL, "
                  "level TEXT NOT NULL, title TEXT NOT NULL, body TEXT, link TEXT)")
        c.execute("INSERT INTO events (t, level, title, body) VALUES (1, 'success', 'Edit done', 'IMG_1')")
    db.init()
    (old,) = events.recent()
    assert old["title"] == "Edit done" and old["kind"] is None and old["params"] == {}
    events.emit("success", "Edit done", "IMG_2", None, "edit_done", {"label": "IMG_2"})
    assert events.recent()[0]["kind"] == "edit_done"


# ---------- errors ----------

def test_coded_error_body():
    e = errors.http(400, errors.coded(ValueError("Password needs at least 8 characters"),
                                      "password_short", min=8))
    assert (e.status_code, e.detail, e.code, e.params) == (400, "Password needs at least 8 characters", "password_short", {"min": 8})
    lookup = errors.http(409, errors.coded(LookupError("Set an account first"), "set_account_first"))
    assert lookup.detail == "Set an account first"  # not "'Set an account first'"
    assert errors.body("x", None) == {"detail": "x"}


@pytest.fixture
def owner(media):
    users.create_user("akhoz", "rahasia123", "owner")
    return _login("akhoz")


def _login(username: str) -> TestClient:
    c = TestClient(app)
    r = c.post("/api/login", json={"username": username, "password": "rahasia123"})
    assert r.status_code == 200, r.text
    return c


@pytest.mark.real_auth
def test_login_errors_have_codes(media):
    users.create_user("akhoz", "rahasia123", "owner")
    r = TestClient(app).post("/api/login", json={"username": "akhoz", "password": "salah"})
    assert r.status_code == 401
    assert r.json() == {"detail": "Wrong username or password", "code": "wrong_login", "params": {}}
    r = TestClient(app).get("/api/me")
    assert r.status_code == 401 and r.json()["code"] == "login_first"


@pytest.mark.real_auth
def test_role_error_has_a_code(owner):
    users.create_user("rina", "rahasia123", "talent")
    r = _login("rina").get("/api/users")
    assert r.status_code == 403 and r.json()["code"] == "role_forbidden"


@pytest.mark.real_auth
def test_member_errors_have_codes_and_params(owner):
    me = owner.get("/api/me").json()["id"]
    r = owner.patch(f"/api/users/{me}", json={"active": False})
    assert r.status_code == 400
    assert r.json() == {"detail": "Keep at least one active owner", "code": "keep_owner", "params": {}}
    r = owner.post("/api/users", json={"username": "x", "password": "short", "role": "talent"})
    assert r.json()["code"] == "password_short" and r.json()["params"] == {"min": users.MIN_PASSWORD}
    r = owner.post("/api/users", json={"username": "akhoz", "password": "rahasia123", "role": "talent"})
    assert r.json()["code"] == "username_taken"
    r = owner.patch("/api/users/U9999", json={"active": False})
    assert r.status_code == 404 and r.json()["code"] == "unknown_member"
    r = owner.put("/api/me/language", json={"language": "fr"})
    assert r.status_code == 400 and r.json()["code"] == "unknown_language"


def test_job_errors_have_codes(media):
    c = TestClient(app)
    r = c.get("/api/jobs/nope")
    assert r.status_code == 404 and r.json()["code"] == "job_not_found"
    db.insert_job(id="j1", video="IMG_1.mp4", status="running")
    r = c.post("/api/jobs/j1/fixes/propose", json={"note": "potong bagian awal"})
    assert r.status_code == 409 and r.json()["code"] == "job_running"


def test_post_errors_have_codes(media):
    db.insert_job(id="j1", video="IMG_1.mp4", status="done")
    r = TestClient(app).put("/api/jobs/j1/posts/shopee", json={"video_url": "https://shopee.co.id/x"})
    assert r.status_code == 409
    assert r.json() == {"detail": "Set an account first", "code": "set_account_first", "params": {}}
    with pytest.raises(PermissionError) as e:
        raise posts._denied()
    assert e.value.code == "report_not_yours"


def test_uncoded_errors_keep_the_plain_shape(media):
    r = TestClient(app).get("/api/products/nope/photo")
    assert r.status_code == 404 and r.json() == {"detail": "no photo"}


def test_every_error_code_is_worded_in_the_dashboard():
    """Each code the app sends has a string in web/src/i18n/errors.ts (both languages share keys)."""
    where = {"http": 2, "coded": 1, "body": 1}
    codes = set()
    for f in APP.glob("*.py"):
        for node in ast.walk(ast.parse(f.read_text(encoding="utf-8"))):
            if not isinstance(node, ast.Call):
                continue
            fn = getattr(node.func, "attr", getattr(node.func, "id", None))
            if fn in where and len(node.args) > where[fn]:
                arg = node.args[where[fn]]
                if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                    codes.add(arg.value)
    assert {"wrong_login", "keep_owner", "login_first", "password_short"} <= codes
    web = (APP.parents[1] / "web" / "src" / "i18n" / "errors.ts").read_text(encoding="utf-8")
    en = web.split("const id")[0]
    missing = sorted(c for c in codes if f"\n  {c}:" not in en)
    assert missing == []
