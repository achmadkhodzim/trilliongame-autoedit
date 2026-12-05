# Team logins and roles: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every dashboard request needs a login; each member has one role (owner, admin, uploader, talent) that the server enforces per route; the owner manages members; the Chrome extension uses a per-user API key.

**Architecture:** A `users` module (backend) owns members, password hashes (stdlib `hashlib.scrypt`), sessions and API keys in the dashboard SQLite database. One HTTP middleware authenticates every `/api` request (session cookie or `X-Api-Key`) and authorizes it against a single rule table (`access.py`) that names, for every API route, which roles may call it; a test fails if a route has no rule. The PWA gets a login page, hides what a role can't use, and a Members page; talent get a "My takes" page.

**Tech Stack:** FastAPI middleware, sqlite3, `hashlib.scrypt` + `secrets` (no new dependencies); React 19 + TanStack Query; `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-05-team-upload-workflow-design.md` (Part 2 only; Part 3, accounts and the Upload menu, gets its own plan).

## Global Constraints

- Roles: `owner` | `admin` | `uploader` | `talent`; one role per person.
- Every `/api` route, media file, preview and event poll needs a valid session, except `POST /api/login`, `GET /api/health` and the static PWA shell.
- Session: random token (stored hashed), HttpOnly cookie `aea_session`, SameSite=Lax, path `/`; lasts 30 days from last use; logout ends it. Cookie marked Secure only on HTTPS requests (`request.url.scheme == "https"` or `X-Forwarded-Proto: https`); plain HTTP on the Wi-Fi keeps working.
- Failed logins limited per username: 5 failures within 60 s lock that username for 60 s (HTTP 429).
- Passwords: at least 8 characters; stored as salted scrypt (`n=2**14, r=8, p=1`, 16-byte salt).
- The first owner is created on the PC with `uv run python -m app.users create-owner <username>` (password typed twice, not echoed). Never trust the client IP (behind `tailscale serve` everything comes from 127.0.0.1).
- The Chrome extension sends `X-Api-Key`; keys are per user, shown once, stored hashed, revocable; only owner and admin can have one.
- The server enforces roles; the PWA only hides.
- Dashboard copy in English, sentence case. Never read raw media or `.env`. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; never commit `engine/autoeditaff/llm.py` or `.superpowers/`.
- Test commands: `cd backend; uv run pytest -q; uv run ruff check app tests`; `cd web; npm test; npm run build`.

## Review Focus

1. A member the owner deactivates, or whose password the owner resets, is logged out everywhere at once (their next request gets 401). Test in Task 4.
2. A video, photo or cover URL opened without a session (e.g. pasted into another browser) gets 401, not the file. Test in Task 2.
3. The owner can't deactivate or demote the last active owner (that would lock everyone out). Test in Task 4.
4. Five wrong passwords lock only that username, and even the right password is refused until the minute is over. Test in Task 2.
5. A route added later without a rule is caught by the test suite, and at runtime only the owner may call it. Test in Task 3.

---

### Task 1: members, passwords, sessions and API keys (storage)

**Files:**
- Create: `backend/app/users.py` (also the `python -m app.users create-owner` entry point)
- Modify: `backend/app/db.py` (tables `users`, `sessions`, `api_keys`, `takes` in `SCHEMA`)
- Test: `backend/tests/test_users.py`

**Interfaces:**
- Tables: `users(id TEXT PK 'U0001', username TEXT UNIQUE COLLATE NOCASE, display_name TEXT, password_hash TEXT, role TEXT, active INTEGER, created REAL)`; `sessions(token_hash TEXT PK, user_id, created, expires, last_seen)`; `api_keys(key_hash TEXT PK, user_id, created)`; `takes(name TEXT PK, uploaded_by TEXT, at REAL)`. User ids use `afstore.products.next_id(c, "U")`.
- Produces (`app.users`):
  - `ROLES = ("owner", "admin", "uploader", "talent")`; `SESSION_DAYS = 30`; `MIN_PASSWORD = 8`
  - `hash_password(pw: str) -> str` / `check_password(pw: str, stored: str) -> bool` (format `scrypt$16384$8$1$<salt b64>$<hash b64>`, constant-time compare)
  - `create_user(username, password, role, display_name=None) -> dict` (ValueError: unknown role, short password, empty or taken username)
  - `get_user(uid) -> dict | None`, `list_users() -> list[dict]`, `find_username(name) -> dict | None` — user dicts never carry `password_hash`
  - `update_user(uid, *, display_name=..., role=..., active=..., password=...) -> dict` — a new password or `active=False` deletes that user's sessions and API keys
  - `authenticate(username, password) -> dict | None` (None for unknown, inactive or wrong)
  - `new_session(uid) -> str` (raw token), `user_for_session(token: str) -> dict | None` (None when expired, unknown or the user is inactive; slides `expires` to now + 30 days, writing at most once per 10 minutes), `end_session(token) -> None`
  - `new_api_key(uid) -> str` (raw key `aea_` + 32 urlsafe chars; replaces the user's old key), `user_for_api_key(key) -> dict | None`, `revoke_api_key(uid) -> None`
  - `record_take(name, uid) -> None`, `takes_of(uid) -> set[str]`
  - `main(argv) -> int`: `create-owner USERNAME` asks for the password twice with `getpass`, refuses a mismatch or short password, prints `Owner <username> created.`

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_users.py` (fixture: `MEDIA_ROOT=tmp_path`, `db.init()`):

```python
def test_password_hash_roundtrip_and_salt():
    a, b = users.hash_password("rahasia123"), users.hash_password("rahasia123")
    assert a != b and a.startswith("scrypt$16384$8$1$")
    assert users.check_password("rahasia123", a) and not users.check_password("rahasia124", a)

def test_create_user_rules(media):
    u = users.create_user("Rina", "rahasia123", "uploader")
    assert (u["id"], u["username"], u["role"], u["active"]) == ("U0001", "Rina", "uploader", True)
    assert "password_hash" not in u
    for bad in (("rina", "rahasia123", "uploader"), ("x", "short", "talent"), ("y", "rahasia123", "boss"), (" ", "rahasia123", "admin")):
        with pytest.raises(ValueError):
            users.create_user(*bad)

def test_authenticate(media):
    u = users.create_user("rina", "rahasia123", "talent")
    assert users.authenticate("RINA", "rahasia123")["id"] == u["id"]
    assert users.authenticate("rina", "wrong-pass") is None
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

def test_new_password_or_deactivation_ends_sessions_and_keys(media):
    u = users.create_user("rina", "rahasia123", "admin")
    tok, key = users.new_session(u["id"]), users.new_api_key(u["id"])
    users.update_user(u["id"], password="baru12345")
    assert users.user_for_session(tok) is None and users.user_for_api_key(key) is None

def test_api_key_replaced_and_revoked(media):
    u = users.create_user("ana", "rahasia123", "admin")
    k1 = users.new_api_key(u["id"]); k2 = users.new_api_key(u["id"])
    assert k2.startswith("aea_") and users.user_for_api_key(k1) is None
    assert users.user_for_api_key(k2)["id"] == u["id"]
    users.revoke_api_key(u["id"])
    assert users.user_for_api_key(k2) is None

def test_create_owner_command(media, monkeypatch, capsys):
    pw = iter(["rahasia123", "rahasia123"])
    monkeypatch.setattr(users.getpass, "getpass", lambda prompt="": next(pw))
    assert users.main(["create-owner", "akhoz"]) == 0
    assert users.find_username("akhoz")["role"] == "owner"
    assert "Owner akhoz created." in capsys.readouterr().out
```

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_users.py -q` — Expected: FAIL (`app.users` missing).

- [ ] **Step 3: Implement** the tables and `app/users.py` as above (tokens and keys stored as sha256 hex of the raw value).

- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests` — Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add backend/app/users.py backend/app/db.py backend/tests/test_users.py
git commit -m "backend: members with roles, hashed passwords, sessions and API keys"
```

---

### Task 2: logging in, and every request needs a login

**Files:**
- Create: `backend/app/auth.py` (login limiter, cookie helpers, `identify`), `backend/tests/conftest.py`
- Modify: `backend/app/main.py` (routes `POST /api/login`, `POST /api/logout`, `GET /api/me`; the middleware)
- Test: `backend/tests/test_auth.py`

**Interfaces:**
- Consumes: Task 1 `authenticate`, `new_session`, `user_for_session`, `end_session`, `user_for_api_key`.
- Produces:
  - `auth.COOKIE = "aea_session"`; `auth.PUBLIC = {("POST", "/api/login"), ("GET", "/api/health")}`
  - `auth.identify(request) -> dict | None` — cookie first, then `X-Api-Key`.
  - `auth.Limiter` with `blocked(username) -> bool`, `failed(username) -> None`, `cleared(username) -> None` (5 failures in 60 s → 60 s lock); module instance `auth.limiter`.
  - Middleware (in `main.py`): for paths starting `/api/` and not in `PUBLIC` (and not `OPTIONS`): no user → `401 {"detail": "Log in first"}`; puts the user on `request.state.user`. It calls `auth.identify` through the module (`auth.identify(request)`, not a `from auth import identify` copy) so tests can patch it. (Task 3 adds the role check here.)
  - `POST /api/login {username, password}` → `200` user dict + cookie (`max_age` 30 days, HttpOnly, SameSite=Lax, Secure on HTTPS); wrong → `401 {"detail": "Wrong username or password"}`; locked → `429 {"detail": "Too many tries. Wait a minute and try again."}`.
  - `POST /api/logout` → ends the session, deletes the cookie, `{"ok": true}`. `GET /api/me` → the user dict.
  - `tests/conftest.py`: an autouse fixture that, unless the test is marked `@pytest.mark.real_auth`, monkeypatches `auth.identify` to return an owner (`{"id": "U0000", "username": "test", "role": "owner", "active": True}`), so the existing tests keep calling routes without logging in. Register the marker in `pyproject.toml` (`[tool.pytest.ini_options] markers`).

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_auth.py` (all marked `real_auth`; fixture creates `rina`/`rahasia123`/`uploader` and a `TestClient`):

```python
def test_api_needs_a_login(api):
    assert api.get("/api/jobs").status_code == 401
    assert api.get("/api/health").status_code == 200

def test_media_urls_need_a_login_too(api):                               # Review Focus 2
    for url in ("/api/jobs/x/video", "/api/jobs/x/download-file", "/api/products/P0001/photo",
                "/api/files/raw?path=x", "/api/jobs/x/thumb/1", "/api/covers/t/a.jpg", "/api/events"):
        assert api.get(url).status_code == 401, url

def test_login_sets_an_httponly_cookie_and_me_works(api):
    r = api.post("/api/login", json={"username": "rina", "password": "rahasia123"})
    assert r.status_code == 200 and r.json()["role"] == "uploader"
    c = r.headers["set-cookie"]
    assert "aea_session=" in c and "HttpOnly" in c and "samesite=lax" in c.lower() and "Secure" not in c
    assert api.get("/api/me").json()["username"] == "rina"

def test_cookie_is_secure_behind_https(api):
    r = api.post("/api/login", json={"username": "rina", "password": "rahasia123"}, headers={"X-Forwarded-Proto": "https"})
    assert "Secure" in r.headers["set-cookie"]

def test_logout_ends_the_session(api):
    api.post("/api/login", json={"username": "rina", "password": "rahasia123"})
    assert api.post("/api/logout").json() == {"ok": True}
    assert api.get("/api/me").status_code == 401

def test_five_wrong_passwords_lock_only_that_username(api):              # Review Focus 4
    for _ in range(5):
        assert api.post("/api/login", json={"username": "rina", "password": "nope-nope"}).status_code == 401
    r = api.post("/api/login", json={"username": "rina", "password": "rahasia123"})
    assert r.status_code == 429 and r.json()["detail"] == "Too many tries. Wait a minute and try again."
    users.create_user("ana", "rahasia123", "admin")
    assert api.post("/api/login", json={"username": "ana", "password": "rahasia123"}).status_code == 200

def test_api_key_header_logs_in(api):
    u = users.find_username("rina")
    key = users.new_api_key(u["id"])
    assert api.get("/api/me", headers={"X-Api-Key": key}).json()["id"] == u["id"]
    assert api.get("/api/me", headers={"X-Api-Key": "aea_wrong"}).status_code == 401
```

Plus a limiter unit test: after 5 `failed("x")` calls, `blocked("x")` is True; with `time.time` moved 61 s on, False.

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_auth.py -q` — Expected: FAIL (401 not returned / routes missing).

- [ ] **Step 3: Implement** `auth.py`, the three routes, the middleware and `conftest.py`.

- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests` — Expected: all pass (the existing 68 through the conftest owner).

- [ ] **Step 5: Commit**

```bash
git add backend/app/auth.py backend/app/main.py backend/tests/conftest.py backend/tests/test_auth.py backend/pyproject.toml
git commit -m "backend: log in with a username and password; every API call needs a login"
```

---

### Task 3: what each role may do

**Files:**
- Create: `backend/app/access.py`
- Modify: `backend/app/main.py` (middleware role check; `GET /api/inputs`, `POST /api/inputs`, `GET /api/jobs` filtered for talent; `POST /api/inputs` records takes)
- Test: `backend/tests/test_access.py`

**Interfaces:**
- Consumes: Task 2 middleware, `request.state.user`; Task 1 `record_take`, `takes_of`.
- Produces: `access.RULES: list[tuple[str, str, frozenset[str]]]` — (method, path template exactly as registered in FastAPI, allowed roles); `access.allowed(method: str, template: str, role: str) -> bool` — owner always True; a (method, template) with no rule → only owner. The middleware resolves the matched route's template (`request.scope["route"].path` after routing — use a dependency-free lookup: iterate `app.routes` and `route.matches(scope)`) and answers `403 {"detail": "Your role can't do this"}`.
- The rule table, one row per registered route (A = admin, U = uploader, T = talent; owner is allowed everywhere and not listed). Routes not in the table are owner only: `DELETE /api/jobs/{jid}`, `DELETE /api/inputs/{name}`, `/api/templates/base`, `PUT`/`DELETE /api/templates/{name}`, `POST /api/bgm`, `POST /api/fonts`, `GET`/`PUT /api/settings`, `GET /api/system`, `POST /api/events/test`, and Task 4's `/api/users…`.

| Routes | Roles |
|---|---|
| `GET /api/me`, `POST /api/logout` | A U T |
| `GET /api/inputs`, `POST /api/inputs`, `GET /api/jobs` | U T (talent see only their own takes and the jobs made from them) |
| `GET /api/events`, `GET /api/events/recent`, `GET /api/activity` | U (they carry every job's news) |
| `GET /api/products`, `/api/products/search`, `/api/products/recent`, `/api/products/{pid}/photo`, `GET /api/shopee/status`, `GET /api/title-suggestions`, `GET /api/product-imports` | A U |
| `POST /api/products`, `PATCH`/`DELETE /api/products/{pid}`, `POST /api/products/{pid}/photo`, `/suggest-title`, `/rerender-covers`, `/links`; `PATCH`/`DELETE /api/links/{lid}`, `POST /api/links/{lid}/move`; `POST`/`DELETE /api/product-imports`; `POST /api/title-suggestions`, `DELETE /api/title-suggestions`, `DELETE /api/title-suggestions/{pid}`; `GET /api/shopee/pending`, `POST /api/shopee/product`, `/fail`, `/status`, `/retry` | A |
| `POST /api/jobs`; every `/api/jobs/{jid}…` route except `DELETE /api/jobs/{jid}`; `GET /api/covers/{template}/{path:path}`; `GET /api/templates`, `GET /api/bgm`, `GET /api/bgm/{name}`, `GET /api/fonts`; `GET /api/files`, `/api/files/thumb`, `/api/files/raw` | U |
| `POST /api/me/api-key`, `DELETE /api/me/api-key` (Task 4) | A |

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_access.py` (`real_auth`; one logged-in client per role via `X-Api-Key` from `users.new_api_key`):

```python
def test_every_api_route_has_a_rule():                                   # Review Focus 5
    ruled = {(m, t) for m, t, _ in access.RULES}
    missing = [(m, r.path) for r in main.app.routes if r.path.startswith("/api/")
               for m in getattr(r, "methods", ()) if m != "HEAD" and (m, r.path) not in ruled
               and (m, r.path) not in auth.PUBLIC]
    assert missing == []

def test_unruled_routes_are_owner_only():
    assert access.allowed("GET", "/api/not-yet", "owner") and not access.allowed("GET", "/api/not-yet", "admin")

@pytest.mark.parametrize("role,method,url,code", [
    ("talent", "GET", "/api/products", 403),
    ("talent", "POST", "/api/jobs", 403),
    ("uploader", "POST", "/api/products/P0001/links", 403),
    ("uploader", "DELETE", "/api/jobs/j1", 403),
    ("admin", "POST", "/api/jobs/j1/download", 403),
    ("admin", "GET", "/api/settings", 403),
    ("uploader", "GET", "/api/settings", 403),
])
def test_roles_are_refused_what_they_cant_do(clients, role, method, url, code):
    r = clients[role].request(method, url, json={})
    assert r.status_code == code and r.json()["detail"] == "Your role can't do this"

def test_talent_see_only_their_own_takes_and_edits(clients, media):
    clients["talent"].post("/api/inputs", files=[("files", ("mine.mp4", b"x", "video/mp4"))])
    (media / "input" / "other.mp4").write_bytes(b"x")                    # copied on the PC: no uploader
    assert [i["name"] for i in clients["talent"].get("/api/inputs").json()] == ["mine.mp4"]
    assert {i["name"] for i in clients["owner"].get("/api/inputs").json()} == {"mine.mp4", "other.mp4"}
    db.insert_job(id="a", video=str(media / "input" / "mine.mp4"), status="queued")
    db.insert_job(id="b", video=str(media / "input" / "other.mp4"), status="queued")
    assert [j["id"] for j in clients["talent"].get("/api/jobs").json()] == ["a"]
```

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_access.py -q` — Expected: FAIL.

- [ ] **Step 3: Implement** `access.py` with the table above (one row per registered (method, template)), the middleware check, and the talent filters (`GET /api/inputs` keeps names in `takes_of(uid)`; `GET /api/jobs` keeps jobs whose `Path(video).name` is in it; `POST /api/inputs` calls `record_take` for each saved name).

- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests` — Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add backend/app/access.py backend/app/main.py backend/tests/test_access.py
git commit -m "backend: each role may only call its own routes; talent see their own takes"
```

---

### Task 4: members page API and API keys

**Files:**
- Modify: `backend/app/main.py` (routes below), `backend/app/access.py` (their rules)
- Test: `backend/tests/test_members.py`

**Interfaces:**
- Consumes: Task 1 user functions.
- Produces (owner only unless said):
  - `GET /api/users` → list; `POST /api/users {username, password, role, display_name?}` → user (400 with the ValueError text).
  - `PATCH /api/users/{uid} {display_name?, role?, active?, password?}` → user; `400 {"detail": "Keep at least one active owner"}` when the change would leave no active owner.
  - `POST /api/me/api-key` (owner, admin) → `{"key": "aea_…"}` shown once; `DELETE /api/me/api-key` → `{"ok": true}`.
  - `GET /api/me` gains `has_api_key: bool`.

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_members.py` (`real_auth`; owner `akhoz` logged in by cookie):

```python
def test_owner_adds_and_lists_members(owner):
    r = owner.post("/api/users", json={"username": "rina", "password": "rahasia123", "role": "talent"})
    assert r.status_code == 200 and r.json()["role"] == "talent"
    assert {u["username"] for u in owner.get("/api/users").json()} == {"akhoz", "rina"}
    assert owner.post("/api/users", json={"username": "x", "password": "short", "role": "talent"}).status_code == 400

def test_deactivating_logs_out_everywhere(owner, login):                 # Review Focus 1
    uid = owner.post("/api/users", json={"username": "rina", "password": "rahasia123", "role": "uploader"}).json()["id"]
    rina = login("rina", "rahasia123")
    assert rina.get("/api/me").status_code == 200
    owner.patch(f"/api/users/{uid}", json={"active": False})
    assert rina.get("/api/me").status_code == 401

def test_password_reset_logs_out_everywhere(owner, login):               # Review Focus 1
    uid = owner.post("/api/users", json={"username": "rina", "password": "rahasia123", "role": "uploader"}).json()["id"]
    rina = login("rina", "rahasia123")
    owner.patch(f"/api/users/{uid}", json={"password": "baru12345"})
    assert rina.get("/api/me").status_code == 401

def test_last_owner_stays(owner):                                         # Review Focus 3
    me = owner.get("/api/me").json()["id"]
    for change in ({"active": False}, {"role": "admin"}):
        r = owner.patch(f"/api/users/{me}", json=change)
        assert r.status_code == 400 and r.json()["detail"] == "Keep at least one active owner"

def test_api_key_shown_once(owner):
    k = owner.post("/api/me/api-key").json()["key"]
    assert k.startswith("aea_") and owner.get("/api/me").json()["has_api_key"] is True
    assert "key" not in owner.get("/api/me").json()
```

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_members.py -q` — Expected: FAIL (404).

- [ ] **Step 3: Implement** the routes and their `access.RULES` rows.

- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests` — Expected: all pass (including `test_every_api_route_has_a_rule`).

- [ ] **Step 5: Commit**

```bash
git add backend/app/main.py backend/app/access.py backend/tests/test_members.py
git commit -m "backend: owner manages members; extension API keys"
```

---

### Task 5: web — login, pages by role, Members, My takes

**Files:**
- Create: `web/src/lib/roles.ts`, `web/src/lib/roles.test.ts`, `web/src/pages/Login.tsx`, `web/src/pages/Members.tsx`, `web/src/pages/MyTakes.tsx`
- Modify: `web/src/lib/api.ts` (`Me`/`Member` types; `req` sends to `/login?next=<current path>` on a 401 from any route except `/api/login`), `web/src/App.tsx` (load `/api/me`; `/login` route outside the shell; nav and routes filtered by role; name + "Log out" at the bottom of the sidebar and in the mobile menu)

**Interfaces:**
- Consumes: Tasks 2–4 routes.
- The shell's event feed (`taskAlerts.ts` polling `/api/events`, `ActivityPill`, `NotificationBell` on `/api/events/recent`) runs only for owner and uploader; other roles don't mount them (they'd get 403).
- Produces (`roles.ts`): `type Role = 'owner' | 'admin' | 'uploader' | 'talent'`; `PAGES: Record<string, Role[]>` — `/` and `/jobs`, `/jobs/:id`, `/jobs/:id/timeline`, `/new`, `/files`: owner, uploader; `/products`: owner, admin, uploader; `/templates`, `/settings`, `/members`: owner; `/takes`: owner, talent. `canOpen(role: Role, path: string): boolean` (matches `:id` segments); `homeFor(role: Role): string` — talent `/takes`, admin `/products`, others `/`.
- Login page: "Username", "Password", button "Log in"; shows the server's `detail` under the form; on success goes to `next` if `canOpen`, else `homeFor(role)`.
- Members page (owner): table of username, name, role (select), active (switch), "Reset password" (prompts for a new one); "Add member" form (username, name, role, password). Below: "Extension key" — "Make a key" shows the key once with a Copy button and the note "Paste it in the Chrome helper's settings. It isn't shown again."; "Remove key".
- My takes (talent): the existing upload control (reuse what `/files` or `/new` uses for `POST /api/inputs`) and a list of the talent's takes with each take's state from `/api/jobs`: "Waiting", "Editing", "Done", "Ready to upload", "Failed".
- A page a role can't open redirects to `homeFor(role)`.

- [ ] **Step 1: Write the failing tests** in `roles.test.ts`:

```ts
test('canOpen by role', () => {
  assert.equal(canOpen('talent', '/takes'), true)
  assert.equal(canOpen('talent', '/products'), false)
  assert.equal(canOpen('uploader', '/jobs/20261204-1/timeline'), true)
  assert.equal(canOpen('admin', '/jobs/x'), false)
  assert.equal(canOpen('admin', '/products'), true)
  assert.equal(canOpen('owner', '/members'), true)
  assert.equal(canOpen('uploader', '/members'), false)
  assert.equal(canOpen('owner', '/no-such-page'), true)
  assert.equal(canOpen('talent', '/no-such-page'), false)
})
test('homeFor', () => {
  assert.deepEqual((['owner', 'admin', 'uploader', 'talent'] as Role[]).map(homeFor), ['/', '/products', '/', '/takes'])
})
```

- [ ] **Step 2: Run** `cd web; npm test` — Expected: FAIL (cannot find `./roles`).

- [ ] **Step 3: Implement** `roles.ts`, the api 401 redirect, Login, App changes, Members, My takes.

- [ ] **Step 4: Run** `cd web; npm test; npm run build` — Expected: pass, build succeeds.

- [ ] **Step 5: Check in the browser** (new tab, `tabId` on every call, close after; the backend restarted only with the queue idle). Before restarting, the user creates the owner with the command in Global Constraints (the executor asks them to run it; it needs their password). Then: `/jobs` without a session lands on `/login`; logging in as the owner shows every page and Members. Creating test members is only done if the user agrees.

- [ ] **Step 6: Commit**

```bash
git add web/src
git commit -m "web: log in, pages by role, Members and My takes"
```

---

### Task 6: Chrome extension sends its API key

**Files:**
- Modify: `extension/background.js` (`store.get` also returns `key`; `api()` sends `X-Api-Key` when set; a 401 sets state `needs_check` with message `Add your extension key in the helper's settings`), `extension/popup.html` + `extension/popup.js` (a password-type "Extension key" field next to the app address, saved with Save), `extension/README.md` (where to get the key), `extension/manifest.json` (version bump)

**Interfaces:**
- Consumes: Task 4 `POST /api/me/api-key`; Task 2 `X-Api-Key`.

- [ ] **Step 1: Implement** the changes above (no JS test harness exists for the extension).

- [ ] **Step 2: Check:** `node --check extension/background.js extension/popup.js` exits 0; with the backend running and a key made on Members, `curl -s -H "X-Api-Key: <key>" localhost:8000/api/shopee/status` answers 200 and without the header 401. (Loading the unpacked extension is the user's step; say so in the report.)

- [ ] **Step 3: Commit**

```bash
git add extension
git commit -m "extension: send the user's extension key"
```
