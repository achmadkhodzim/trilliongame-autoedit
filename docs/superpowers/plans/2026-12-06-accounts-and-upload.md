# Accounts and the Upload workflow: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each video belongs to one account (a Shopee + TikTok pair) taken from its input folder. Ready videos show in a new Upload menu, which records every download and holds one report per platform: the posted video link plus the seller links it carried. Every link shows how many posted videos carry it.

**Architecture:** New backend modules: `accounts.py` (accounts and folders), `posts.py` (downloads, upload reports, link counts and upload state) and `takes.py` (the take list across folders), each on the dashboard SQLite through `db.conn()`. Routes go in `main.py` with their rows in `access.py`; the existing `test_every_api_route_has_a_rule` makes a missing row fail. The web gets an Upload page, an Accounts page, link counts with sorting, and takes grouped by account.

**Tech Stack:** FastAPI, sqlite3, pytest; React 19, TanStack Query 5, shadcn/ui, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-05-team-upload-workflow-design.md`, Part 3, plus "Calls made after the builder check". Parts 1–2 are built: products with links (`afstore`), `jobs.video_id`, logins with roles, `access.RULES`, the `takes` table.

## Global Constraints

- An account is `id` (`A0001`… from `afstore.products.next_id(c, "A")`, the same counter scheme as P/L/V; the spec's "`A01`…" was an example), `name` ("Akun 1"), `folder` (`akun1`), `studio` (free text), `shopee_username`, `tiktok_username`, `active`, `created`. Creating an account creates `$MEDIA_ROOT/input/<folder>/`.
- Folder names: lowercase `[a-z0-9_-]{1,40}`, unique, never changed after creation. Folders are matched case-insensitively, because Windows paths are.
- A take's account is the account folder it sits in, one level under `input/`. A take straight in `input/` has no account. Any other subfolder is ignored.
- `jobs.account_id` is set when the job is created and never set again by the system. Only the owner changes it, and never once the video has a report.
- Ready means: status `done`, ready mark set, at least one cover.
- `downloads(id, job_id, user_id, file_name, at)`: one row each time the download file is served (GET, not HEAD). Downloading doesn't change a video's state.
- `posts(id, job_id, platform, video_url, reported_by, reported_at, updated_by, updated_at)`, `UNIQUE(job_id, platform)`. `post_links(post_id, link_id)`.
- Platforms: `shopee`, `tiktok`. A report's video link must have that platform's host (`afstore.products.platform_of(url) == platform`). Its seller links must be active links of the video's product on that platform.
- Limits come from setting `link_limits`, default `{"shopee": 6, "tiktok": null}`, where `null` means no limit.
- The reporter or the owner can edit or remove a report.
- A video's upload state is `ready` (no reports), `shopee`, `tiktok` or `both`.
- While a video has any report: changing its product, deleting it and changing its account answer `409 {"detail": "Remove its upload reports first"}`. A re-run is allowed and keeps the reports.
- A video without an account can't be downloaded or reported: `409 {"detail": "Set an account first"}`. This applies everywhere, not only in the Upload menu (Ruling in Task 3).
- Link counts include only posted videos, i.e. `post_links` rows, never downloads.
- Roles:
  - Upload menu, downloads and reports: owner and uploader.
  - Accounts list: all logged-in roles (talent pick a folder).
  - Accounts add or edit, set a video's account, link limits: owner only.
- Dashboard copy in English, sentence case. Never read raw media or `.env`. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit `engine/autoeditaff/llm.py` or `.superpowers/`. Never restart the live backend on :8000 during the build.
- Test commands: `cd backend; uv run pytest -q; uv run ruff check app tests` and `cd web; npm test; npm run build`.

## Review Focus

1. **Folder lookalikes:** a folder named `Akun1` for account folder `akun1` counts as that account, and a stray folder (`input/old/`) is neither listed nor usable. Test in Task 2.
2. **Path tricks in take names:** `../x.mp4`, `akun1/../../.env` and `old/x.mp4` in create-job, upload or delete give 400 and touch nothing. Test in Task 2.
3. **Bad report links:** a link of another product, of the other platform, inactive, or one over the limit gives 400 and changes nothing (the old report stays as it was). Test in Task 4.
4. **Someone else's report:** a second uploader can't overwrite or remove a report another uploader made (403); the owner can. Test in Task 4.
5. **Reported videos stay safe:** change-product, delete, set-account give 409; a re-run keeps the reports, and the video stays in the Upload list after the re-run clears its ready mark. Test in Task 4 (guards) and Task 5 (list).

---

### Task 1: accounts

**Files:**
- Create: `backend/app/accounts.py`
- Modify:
  - `backend/app/db.py`: `accounts` table; `jobs.account_id TEXT` column added in `init` like `video_id`.
  - `backend/app/main.py`: routes; `account_id` set in `create_jobs` and `worker.import_existing`.
  - `backend/app/worker.py`: `import_existing`.
  - `backend/app/access.py`: rows.
- Test: `backend/tests/test_accounts.py`

**Interfaces:**
- Produces (`app.accounts`):
  - `create_account(name: str, folder: str, studio: str = "", shopee_username: str = "", tiktok_username: str = "") -> dict`. Raises ValueError for a bad or taken folder (case-insensitive) or an empty name. Makes the folder.
  - `list_accounts(active_only: bool = False) -> list[dict]` (oldest first), `get_account(aid) -> dict | None`.
  - `update_account(aid, *, name=..., studio=..., shopee_username=..., tiktok_username=..., active=...) -> dict`. Has no `folder` parameter, so the folder can't be changed.
  - `account_for_path(video: str | Path) -> str | None`. Returns the account id when the file's parent folder, relative to `input_dir()`, equals an account folder case-insensitively; else None.
- Routes:
  - `GET /api/accounts`: A U T.
  - `POST /api/accounts`: owner; 400 with the ValueError text.
  - `PATCH /api/accounts/{aid}`: owner; 404 for an unknown id.
  - `PUT /api/jobs/{jid}/account {account_id: str | null}`: owner; 404 for an unknown job; 400 for an unknown account. Task 4 adds the reported-video 409 here.
- `_job_public` adds `account_id` (already a column) and `account_name`.

- [ ] **Step 1: Write the failing tests** (fixture: tmp `MEDIA_ROOT`, `db.init()`):

```python
def test_create_account_makes_its_folder(media):
    a = accounts.create_account("Akun 1", "akun1", studio="Studio A", shopee_username="omg.id")
    assert (a["id"], a["folder"], a["active"]) == ("A0001", "akun1", True)
    assert (media / "input" / "akun1").is_dir()

@pytest.mark.parametrize("folder", ["", "Akun1", "akun 1", "../x", "a/b", "x" * 41])
def test_bad_folders_are_refused(media, folder):
    with pytest.raises(ValueError):
        accounts.create_account("X", folder)

def test_folder_is_unique_ignoring_case(media):
    accounts.create_account("Akun 1", "akun1")
    (media / "input" / "AKUN2").mkdir()
    accounts.create_account("Akun 2", "akun2")             # an existing folder is adopted, not an error
    with pytest.raises(ValueError):
        accounts.create_account("Again", "akun1")

def test_account_for_path(media):
    a = accounts.create_account("Akun 1", "akun1")
    inp = media / "input"
    assert accounts.account_for_path(inp / "akun1" / "IMG_1.mp4") == a["id"]
    assert accounts.account_for_path(inp / "Akun1" / "IMG_1.mp4") == a["id"]
    assert accounts.account_for_path(inp / "IMG_1.mp4") is None
    assert accounts.account_for_path(inp / "old" / "IMG_1.mp4") is None

def test_imported_cli_job_gets_its_account(media):                       # worker.import_existing
    a = accounts.create_account("Akun 1", "akun1")
    d = media / "work" / "j1"; d.mkdir(parents=True)
    (d / "job.json").write_text(json.dumps({"video": str(media / "input" / "akun1" / "IMG_1.mp4")}))
    worker.import_existing()
    assert db.get_job("j1")["account_id"] == a["id"]

def test_owner_sets_an_account(client, media):
    a = accounts.create_account("Akun 1", "akun1")
    db.insert_job(id="j1", video=str(media / "input" / "x.mp4"), status="done")
    assert client.put("/api/jobs/j1/account", json={"account_id": a["id"]}).json()["account_id"] == a["id"]
    assert client.put("/api/jobs/j1/account", json={"account_id": "A9999"}).status_code == 400
```

Also two route tests (`real_auth`): an uploader gets 403 from `POST /api/accounts`, and a talent gets 200 from `GET /api/accounts`.

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_accounts.py -q`. Expected: FAIL (`app.accounts` missing).
- [ ] **Step 3: Implement.** `create_jobs` (main.py ~436) passes `account_id=accounts.account_for_path(v)` to every `db.insert_job`, and so does `import_existing` (worker.py ~346). Creating a job from `akun1/IMG_1.mp4` through the route is Task 2's test.
- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests`. Expected: all pass.
- [ ] **Step 5: Commit**

```bash
git add backend/app/accounts.py backend/app/db.py backend/app/main.py backend/app/worker.py backend/app/access.py backend/tests/test_accounts.py
git commit -m "backend: accounts with their own input folder; each video gets the account of its folder"
```

---

### Task 2: takes across account folders

**Files:**
- Create: `backend/app/takes.py`
- Modify: `backend/app/main.py`
  - `list_inputs`, `upload_inputs`, `delete_input` (path becomes `{name:path}`), `create_jobs`' video lookup;
  - the talent filters in `GET /api/jobs` and `GET /api/inputs`.
- Modify: `backend/app/access.py` (the renamed delete template)
- Test: `backend/tests/test_takes.py`

**Interfaces:**
- Consumes: Task 1 `list_accounts`, `account_for_path`.
- Produces (`app.takes`):
  - `rel(p: Path) -> str`: the take's name relative to `input_dir()` with `/`, e.g. `akun1/IMG_1.mp4` or `IMG_1.mp4`.
  - `resolve(name: str) -> Path`: the file under `input_dir()` or a known account folder (case-insensitive). Raises ValueError for anything else: other folders, `..`, absolute paths, deeper paths or a wrong extension. It does not require the file to exist.
  - `list_takes() -> list[dict]`: files in `input/` and in each account folder, newest first. Each is `{name, account_id, account_name, size_mb, modified, jobs}`, where `jobs` counts jobs whose `takes.rel(Path(video))` equals `name`.
- Takes records (`users.record_take`) and the talent filters use `takes.rel(...)` names. Records made before this task hold bare names, which equal `rel` for files in `input/`, so they keep working.
- `POST /api/inputs` takes an optional form field `account_id`. The take is saved in that account's folder, else in `input/`. Talent must give one: `400 {"detail": "Pick an account"}`. An unknown or inactive account gives 400.
- `POST /api/jobs` `videos` accepts take names (`akun1/IMG_1.mp4` or `IMG_1.mp4`), through `takes.resolve`. A name that resolves but doesn't exist gives 400 `video not found in input: <name>` as today.

- [ ] **Step 1: Write the failing tests:**

```python
def test_takes_list_root_and_account_folders_only(client, media):          # Review Focus 1
    a = accounts.create_account("Akun 1", "akun1")
    inp = media / "input"
    (inp / "root.mp4").write_bytes(b"x")
    (inp / "akun1" / "a.mp4").write_bytes(b"x")
    (inp / "old").mkdir(); (inp / "old" / "stray.mp4").write_bytes(b"x")
    got = {t["name"]: t["account_id"] for t in client.get("/api/inputs").json()}
    assert got == {"root.mp4": None, "akun1/a.mp4": a["id"]}

def test_upload_into_an_account_folder(client, media):
    a = accounts.create_account("Akun 1", "akun1")
    r = client.post("/api/inputs", data={"account_id": a["id"]}, files=[("files", ("t.mp4", b"x", "video/mp4"))])
    assert r.json() == ["akun1/t.mp4"] and (media / "input" / "akun1" / "t.mp4").exists()

@pytest.mark.parametrize("name", ["../x.mp4", "akun1/../../.env", "old/x.mp4", "akun1/sub/x.mp4", "C:/x.mp4"])
def test_path_tricks_are_refused(client, media, name):                     # Review Focus 2
    accounts.create_account("Akun 1", "akun1")
    assert client.post("/api/jobs", json={"videos": [name], "product": "X"}).status_code == 400
    assert client.delete(f"/api/inputs/{name}").status_code in (400, 404)
```

Plus `real_auth` tests:
- A talent uploading without `account_id` gets 400 "Pick an account".
- A talent uploading with an account then sees `akun1/t.mp4` in `GET /api/inputs`, and only their own takes.
- `POST /api/jobs {"videos": ["akun1/IMG_1.mp4"], "product": "Lipcream OMG"}` returns a job with that account's `account_id` and `account_name`.

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_takes.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** `takes.py` and the route changes. `DELETE /api/inputs/{name:path}` stays owner only; update its `access.RULES` template.
- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests`. Expected: all pass.
- [ ] **Step 5: Commit**

```bash
git add backend/app/takes.py backend/app/main.py backend/app/access.py backend/tests/test_takes.py
git commit -m "backend: takes live in account folders; uploads pick an account"
```

---

### Task 3: download records

**Files:**
- Create: `backend/app/posts.py` (this task: downloads only)
- Modify:
  - `backend/app/db.py`: tables `downloads`, `posts`, `post_links`, all created here.
  - `backend/app/main.py`: `prepare_download` and `download_file` (~828-855).
  - `backend/app/access.py`: rows.
- Test: `backend/tests/test_posts.py`

**Interfaces:**
- Produces (`app.posts`):
  - `record_download(job_id: str, user_id: str, file_name: str) -> None`.
  - `downloads_of(job_id: str) -> list[dict]`: newest first, `{user_id, display_name, file_name, at}`.
- `GET /api/jobs/{jid}/download-file` records one row when it serves the file (GET only; HEAD never records).
- Both download routes answer `409 {"detail": "Set an account first"}` when the job has no `account_id`.
- `GET /api/jobs/{jid}/downloads` (owner, uploader) returns `downloads_of`.

- [ ] **Step 1: Write the failing tests:**

```python
def test_each_download_is_recorded(owner_client, done_job):
    owner_client.post(f"/api/jobs/{done_job}/download")
    for _ in range(2):
        assert owner_client.get(f"/api/jobs/{done_job}/download-file").status_code == 200
    owner_client.head(f"/api/jobs/{done_job}/download-file")
    d = owner_client.get(f"/api/jobs/{done_job}/downloads").json()
    assert len(d) == 2 and d[0]["file_name"].endswith(".mp4")

def test_no_account_no_download(owner_client, done_job):
    db.update_job(done_job, account_id=None)
    r = owner_client.post(f"/api/jobs/{done_job}/download")
    assert r.status_code == 409 and r.json()["detail"] == "Set an account first"
```

The `done_job` fixture is a job with status `done`, an account, and an output, a thumbnail and a download file made from tiny placeholder files under tmp `MEDIA_ROOT`. Stub `downloads.prepare` so it writes a placeholder file and FFmpeg never runs. `owner_client` is a `real_auth` client logged in as an owner, so the record has a real user id.

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_posts.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests`. Expected: all pass.
- [ ] **Step 5: Commit**

```bash
git add backend/app/posts.py backend/app/db.py backend/app/main.py backend/app/access.py backend/tests/test_posts.py
git commit -m "backend: record who downloads each video; no download without an account"
```

---

### Task 4: upload reports

**Files:**
- Modify:
  - `backend/app/posts.py`
  - `backend/app/main.py`: routes; guards in `change_job_product`, `delete_job`, `PUT /api/jobs/{jid}/account`; `upload_state` in `_job_public`; `link_limits` in settings.
  - `backend/app/access.py`
- Test: `backend/tests/test_posts.py`

**Interfaces:**
- Consumes: Task 3 tables; `afstore.products.platform_of`, `get_product(c, pid)["links"]`.
- Produces (`app.posts`):
  - `PLATFORMS = ("shopee", "tiktok")`.
  - `limits() -> dict[str, int | None]`: setting `link_limits` merged over `{"shopee": 6, "tiktok": None}`.
  - `get_posts(job_id) -> dict[str, dict]`: keyed by platform. Each is `{video_url, link_ids, reported_by, reported_by_name, reported_at, updated_by, updated_at}`.
  - `save_post(job: dict, platform: str, video_url: str, link_ids: list[str], user: dict) -> dict`: creates or replaces, in one transaction.
    - Raises `ValueError` (400) for: unknown platform, wrong host, a link that isn't an active link of this product on this platform, a duplicate link, or more links than the limit.
    - Raises `PermissionError` (403) when the report exists and `user` is neither its reporter nor an owner.
    - Raises `LookupError` (409) when the job isn't ready or has no account. Ready per Global Constraints; a report already there may be edited even after a re-run cleared the ready mark.
  - `delete_post(job_id, platform, user) -> None`: same 403 rule; deleting a missing report is a no-op.
  - `upload_state(job_id) -> str`: `ready` | `shopee` | `tiktok` | `both`.
  - `has_posts(job_id) -> bool`.
- Routes (owner, uploader):
  - `GET /api/jobs/{jid}/posts`
  - `PUT /api/jobs/{jid}/posts/{platform} {video_url, link_ids}`
  - `DELETE /api/jobs/{jid}/posts/{platform}`
- Error mapping: ValueError → 400 with its text; PermissionError → `403 {"detail": "Only the reporter or the owner can change this report"}`; LookupError → 409 with its text (`"Set an account first"`, or `"Mark the edit ready first"`).
- Guards: change-product, delete-job and set-account answer `409 {"detail": "Remove its upload reports first"}` when `has_posts`.
- `_job_public` adds `upload_state`.
- `GET /api/settings` returns `link_limits`; `PUT /api/settings` accepts `link_limits: {shopee?: int | None, tiktok?: int | None}`, each a positive int or null.

- [ ] **Step 1: Write the failing tests** (fixtures: a ready job on product P with links Shopee `L1`, `L2`, TikTok `L3`, an inactive Shopee `L4`, and another product's Shopee `L9`; `uploader`, `uploader2`, `owner` clients):

```python
def test_report_per_platform_and_state(uploader, ready_job):
    r = uploader.put(f"/api/jobs/{ready_job}/posts/shopee", json={"video_url": "https://shopee.co.id/video/abc", "link_ids": ["L1", "L2"]})
    assert r.status_code == 200
    assert uploader.get(f"/api/jobs/{ready_job}").json()["upload_state"] == "shopee"
    uploader.put(f"/api/jobs/{ready_job}/posts/tiktok", json={"video_url": "https://vt.tiktok.com/ZS1/", "link_ids": ["L3"]})
    assert uploader.get(f"/api/jobs/{ready_job}").json()["upload_state"] == "both"

@pytest.mark.parametrize("body", [
    {"video_url": "https://vt.tiktok.com/ZS1/", "link_ids": ["L1"]},            # wrong host for shopee
    {"video_url": "https://shopee.co.id/video/a", "link_ids": ["L3"]},          # tiktok link on shopee
    {"video_url": "https://shopee.co.id/video/a", "link_ids": ["L9"]},          # another product's link
    {"video_url": "https://shopee.co.id/video/a", "link_ids": ["L4"]},          # inactive
    {"video_url": "https://shopee.co.id/video/a", "link_ids": ["L1", "L1"]},
])
def test_bad_reports_change_nothing(uploader, ready_job, body):             # Review Focus 3
    uploader.put(f"/api/jobs/{ready_job}/posts/shopee", json={"video_url": "https://shopee.co.id/video/ok", "link_ids": ["L1"]})
    assert uploader.put(f"/api/jobs/{ready_job}/posts/shopee", json=body).status_code == 400
    assert uploader.get(f"/api/jobs/{ready_job}/posts").json()["shopee"]["link_ids"] == ["L1"]

def test_limit_from_settings(owner, uploader, ready_job):
    owner.put("/api/settings", json={"link_limits": {"shopee": 1}})
    r = uploader.put(f"/api/jobs/{ready_job}/posts/shopee", json={"video_url": "https://shopee.co.id/video/a", "link_ids": ["L1", "L2"]})
    assert r.status_code == 400

def test_only_reporter_or_owner_changes_a_report(uploader, uploader2, owner, ready_job):   # Review Focus 4
    uploader.put(f"/api/jobs/{ready_job}/posts/shopee", json={"video_url": "https://shopee.co.id/video/a", "link_ids": []})
    r = uploader2.put(f"/api/jobs/{ready_job}/posts/shopee", json={"video_url": "https://shopee.co.id/video/b", "link_ids": []})
    assert r.status_code == 403 and uploader2.delete(f"/api/jobs/{ready_job}/posts/shopee").status_code == 403
    assert owner.delete(f"/api/jobs/{ready_job}/posts/shopee").status_code == 200

def test_reported_video_is_locked(owner, uploader, ready_job):                # Review Focus 5
    uploader.put(f"/api/jobs/{ready_job}/posts/tiktok", json={"video_url": "https://vt.tiktok.com/ZS1/", "link_ids": []})
    for r in (owner.post(f"/api/jobs/{ready_job}/change-product", json={"product": "Other"}),
              owner.delete(f"/api/jobs/{ready_job}"),
              owner.put(f"/api/jobs/{ready_job}/account", json={"account_id": None})):
        assert r.status_code == 409 and r.json()["detail"] == "Remove its upload reports first"

def test_not_ready_or_no_account(uploader, ready_job):
    db.update_job(ready_job, ready=None)
    assert uploader.put(f"/api/jobs/{ready_job}/posts/shopee", json={"video_url": "https://shopee.co.id/video/a", "link_ids": []}).status_code == 409
```

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_posts.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests`. Expected: all pass.
- [ ] **Step 5: Commit**

```bash
git add backend/app/posts.py backend/app/main.py backend/app/access.py backend/tests/test_posts.py
git commit -m "backend: upload reports per platform with the seller links they carried"
```

---

### Task 5: link counts and the Upload list

**Files:**
- Modify:
  - `backend/app/posts.py`
  - `backend/app/main.py`: product responses; new route.
  - `backend/app/access.py`
- Test: `backend/tests/test_upload_list.py`

**Interfaces:**
- Consumes: Tasks 1, 3 and 4.
- Produces:
  - `posts.link_stats() -> dict[str, dict]`: `{link_id: {"posts": int, "last_post": float | None}}`, counted from `post_links` joined to `posts` (`last_post` = newest `reported_at`).
  - Every product dict returned by `GET /api/products`, `/api/products/search`, `/api/products/recent` and the product write routes has each link with `posts` and `last_post` (0 / null when unused).
  - `GET /api/upload?account=<aid>&state=<ready|shopee|tiktok|both>` (owner, uploader) returns `{"limits": {...}, "accounts": [...], "videos": [...]}`.
    - `videos` holds every job that is ready or has any report, newest first.
    - Each video: `{id, video_id, product_id, product_name, account_id, account_name, state, ready, has_cover, downloads: {count, last_by, last_at}, posts: get_posts(id)}`.
    - Both filters are optional. A job without an account is listed with `account_id: null`.

- [ ] **Step 1: Write the failing tests:**

```python
def test_counts_only_posted_videos(uploader, ready_job, ready_job2):
    uploader.post(f"/api/jobs/{ready_job}/download"); uploader.get(f"/api/jobs/{ready_job}/download-file")
    uploader.put(f"/api/jobs/{ready_job2}/posts/shopee", json={"video_url": "https://shopee.co.id/video/a", "link_ids": ["L1"]})
    p = next(p for p in uploader.get("/api/products").json() if p["id"] == "P0001")
    links = {l["id"]: l for l in p["links"]}
    assert (links["L1"]["posts"], links["L2"]["posts"]) == (1, 0) and links["L1"]["last_post"]

def test_upload_list_states_and_filters(uploader, ready_job, ready_job2, account2):
    uploader.put(f"/api/jobs/{ready_job}/posts/tiktok", json={"video_url": "https://vt.tiktok.com/ZS1/", "link_ids": []})
    rows = {v["id"]: v["state"] for v in uploader.get("/api/upload").json()["videos"]}
    assert rows == {ready_job: "tiktok", ready_job2: "ready"}
    assert [v["id"] for v in uploader.get("/api/upload?state=ready").json()["videos"]] == [ready_job2]
    assert uploader.get(f"/api/upload?account={account2}").json()["videos"] == []

def test_posted_video_stays_after_rerun_clears_ready(uploader, ready_job):   # Review Focus 5
    uploader.put(f"/api/jobs/{ready_job}/posts/shopee", json={"video_url": "https://shopee.co.id/video/a", "link_ids": []})
    db.update_job(ready_job, ready=None, status="queued")
    v = {v["id"]: v for v in uploader.get("/api/upload").json()["videos"]}[ready_job]
    assert v["state"] == "shopee" and v["posts"]["shopee"]["video_url"].endswith("/a")
```

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_upload_list.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** Compute `link_stats` once per request, never once per product.
- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests`. Expected: all pass.
- [ ] **Step 5: Commit**

```bash
git add backend/app/posts.py backend/app/main.py backend/app/access.py backend/tests/test_upload_list.py
git commit -m "backend: link counts from posted videos; the Upload list"
```

---

### Task 6: web: accounts, takes by account, link limits

**Files:**
- Create: `web/src/pages/Accounts.tsx`
- Modify:
  - `web/src/lib/api.ts`: types `Account`; `Job.account_id`, `Job.account_name`, `Job.upload_state`; `InputVideo.account_id`, `InputVideo.account_name`.
  - `web/src/lib/roles.ts` (+ test): `/accounts` owner only.
  - `web/src/App.tsx`: route and nav.
  - `web/src/pages/NewJob.tsx`: takes grouped by account; the owner's upload picks an account.
  - `web/src/pages/MyTakes.tsx`: an account picker before upload (required); state "Posted" when `upload_state !== 'ready'` and the job is done.
  - `web/src/pages/Jobs.tsx`: the account name on each row; for the owner, a "Set account" bulk action over the selected or filtered rows, calling `PUT /api/jobs/{jid}/account` per job and showing how many were refused ("Remove its upload reports first").
  - `web/src/pages/Settings.tsx`: a "Seller links per video" card with Shopee and TikTok number fields (empty = no limit).

**Interfaces:**
- Consumes: Task 1 and Task 2 routes; settings `link_limits` from Task 4.
- Accounts page (owner): a list of name, folder (read-only after creation), studio, Shopee username, TikTok username and an active switch. Below it, an "Add account" form: name, folder, studio and the two usernames. Under the folder field: "Takes go in input/<folder> on the PC."

- [ ] **Step 1: Write the failing test** in `roles.test.ts`: `canOpen('owner','/accounts') === true`, `canOpen('uploader','/accounts') === false`. Add to `lib/` a pure `groupTakes(takes: InputVideo[]): {account_id: string | null, account_name: string, takes: InputVideo[]}[]` with a test: groups in account order, "No account" last.
- [ ] **Step 2: Run** `cd web; npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** the pages and changes above.
- [ ] **Step 4: Run** `cd web; npm test; npm run build`. Expected: pass.
- [ ] **Step 5: Commit**

```bash
git add web/src
git commit -m "web: accounts, takes by account, set a video's account, link limits"
```

---

### Task 7: web: the Upload menu and link counts

**Files:**
- Create:
  - `web/src/pages/Upload.tsx`
  - `web/src/components/upload/ReportPanel.tsx`
  - `web/src/components/DownloadButton.tsx` (moved out of `JobDetail.tsx`, which then imports it)
- Modify:
  - `web/src/lib/links.ts` (+ test): `sortLinks`.
  - `web/src/components/products/ProductLinks.tsx`: count and sort.
  - `web/src/lib/roles.ts` (+ test): `/upload` for owner and uploader.
  - `web/src/App.tsx`: nav item "Upload" after Jobs.
  - `web/src/lib/api.ts`: `ProductLink.posts`, `ProductLink.last_post`, the Upload list types.

**Interfaces:**
- Consumes: Tasks 3–5 routes.
- Produces:
  - `sortLinks(links: ProductLink[], by: 'fewest' | 'most' | 'last_used' | 'newest'): ProductLink[]`.
    - `fewest` (the default): posts ascending, then newest first.
    - `most`: posts descending.
    - `last_used`: `last_post` descending, never-used last.
    - `newest`: `created` descending.
  - `ProductLinks` shows each link's count ("3 videos", "No videos yet") and a Sort select with labels "Fewest videos", "Most videos", "Last used" and "Newest".
- Upload page: header filters for account (All + accounts) and state ("Ready", "Shopee only", "TikTok only", "Both", plus "All"). Each row shows:
  - the video id and product name;
  - the account name, or "Set an account first", which links the owner to the Jobs list;
  - the state;
  - the last download ("downloaded by Rina 10:12");
  - Download (the moved `DownloadButton`; refreshes the list after);
  - "Report Shopee" and "Report TikTok", or "Edit" where a report exists.
- `ReportPanel` (a dialog or sheet, per platform):
  - "Video link" field.
  - The product's links on that platform, with counts, the Sort select and checkboxes. Ticking stops at the limit, with the note "Shopee allows 6 links" from `limits`; with no limit, no note.
  - Save shows the server's `detail` on error.
  - Remove report appears for an existing report and asks for confirmation.
  - No Download or Report without an account.

- [ ] **Step 1: Write the failing tests** in `links.test.ts`:

```ts
const L = (id: string, posts: number, last_post: number | null, created: number) => ({ id, posts, last_post, created }) as ProductLink
test('sortLinks', () => {
  const ls = [L('a', 2, 50, 1), L('b', 0, null, 3), L('c', 2, 90, 2)]
  assert.deepEqual(sortLinks(ls, 'fewest').map((l) => l.id), ['b', 'c', 'a'])
  assert.deepEqual(sortLinks(ls, 'most').map((l) => l.id), ['c', 'a', 'b'])
  assert.deepEqual(sortLinks(ls, 'last_used').map((l) => l.id), ['c', 'a', 'b'])
  assert.deepEqual(sortLinks(ls, 'newest').map((l) => l.id), ['b', 'c', 'a'])
})
```

Also `roles.test.ts`: `canOpen('uploader','/upload')` is true; `canOpen('admin','/upload')` and `canOpen('talent','/upload')` are false.

- [ ] **Step 2: Run** `cd web; npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cd web; npm test; npm run build`. Expected: pass.
- [ ] **Step 5: Check in the browser** with the controller. Ask the user before:
  - restarting the backend (only with the queue idle);
  - creating accounts on their real data;
  - any Download or report on a real video.

  The owner sees Upload, Accounts, link counts and the Set account action.
- [ ] **Step 6: Commit**

```bash
git add web/src
git commit -m "web: the Upload menu with download records and upload reports; link counts and sorting"
```
