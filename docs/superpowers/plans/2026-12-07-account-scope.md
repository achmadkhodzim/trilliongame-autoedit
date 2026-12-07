# Accounts per Member and the Active Account Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner assigns accounts per member; members see and act only on their accounts' videos (server-enforced); one active-account picker drives every account-aware page.

**Architecture:** A new `backend/app/scope.py` answers "which accounts may this user see" (a frozen `Scope`). The login middleware refuses any `{jid}` route outside the scope with 404, so every per-video route is covered in one place; list and count routes filter through the same helpers. The web reads the user's accounts and active account from `/api/me` and sends `account=` on list requests.

**Tech Stack:** FastAPI + SQLite (backend/app), pytest; React 19 + TanStack Query v5 + shadcn (web/src), node:test for pure libs (`npm test`), `npx tsc -b`.

**Spec:** docs/superpowers/specs/2026-12-07-account-scope-design.md

## Global Constraints

- Roles: `owner | admin | uploader | talent`. Owner sees every account and every no-account video; nothing about the owner changes.
- Admin, uploader, talent see only accounts in `user_accounts`. No-account videos: owner, and admins holding ≥1 account. Uploaders and talent never see them.
- A refused single video answers **404** `job_not_found` (never 403), on every `/api/jobs/{jid}...` route.
- `account` query value: absent or `all` = everything the user may see; `none` = no-account videos (only when the user may see them, else empty); an account id = that account (empty when not held).
- Active account: `users.active_account` (NULL = all mine). Set only to an **active** account the user holds, else 400 `account_not_yours`. Reading it returns NULL when it is no longer held or no longer active.
- One-time grant on first start: every existing non-owner user gets every existing account (setting key `accounts_granted_v1`). New users start with none. New accounts are given to no one.
- Seller-link `posts` / `by_account` count by `posts.account_id`; visibility of a video uses `jobs.account_id`.
- Error codes are added to `web/src/i18n/errors.ts` (both `en` and `id`) for every new code: `account_not_yours`, `unknown_account`.
- Every new UI string in both `en` and `id` blocks; 44 px tap targets on phones (`h-11 md:h-10`).
- Existing tests that act as a non-owner must be given accounts in their fixtures (`scope.set_accounts`); never weaken the rule to make an old test pass.
- Git: never stash, reset, restore, or clean; commit only your task's files. End commit messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A member opens a shared link `/jobs/<id>` of another account: the API answers 404 on the job and on its files (`/video`, `/thumb/0`, `/download-file`); the page shows "not found", not a crash. (Task 2 test `test_other_account_job_is_404_everywhere`.)
2. The owner removes a member's active account: `/api/me` then returns `active_account: null` and lists show all their accounts. (Task 1 test `test_active_account_falls_back_when_revoked`.)
3. A member with no accounts yet: lists are empty without errors; the picker says to ask the owner. (Task 3 test `test_member_without_accounts_sees_nothing`; Task 4 hint.)
4. Guessing a take path: `/api/files/raw?path=input/<other folder>/x.mp4` answers 404 for a member who does not hold that folder's account. (Task 3 test `test_files_raw_other_account_404`.)
5. An uploader whose picker is "All my accounts" uploads takes: they must choose an account; with exactly one account it is preselected. (Task 5 lib test `defaultUploadAccount`.)

---

### Task 1: Scope core, storage and migration

**Files:**
- Create: `backend/app/scope.py`
- Modify: `backend/app/db.py` (SCHEMA + `init()`)
- Test: `backend/tests/test_scope.py`

**Interfaces:**
- Produces (all in `app.scope`):
  - `@dataclass(frozen=True) class Scope: all: bool; accounts: frozenset[str]; no_account: bool`
  - `scope_of(user: dict) -> Scope` — owner: `Scope(True, frozenset(all account ids), True)`; admin: held ids, `no_account = bool(held)`; uploader/talent: held ids, `no_account=False`.
  - `sees_account(s: Scope, account_id: str | None) -> bool`
  - `sees_job(s: Scope, job: dict) -> bool` (by `job["account_id"]`)
  - `matches(s: Scope, job: dict, account: str | None) -> bool` — the `account` query rule from Global Constraints, ANDed with `sees_job`.
  - `accounts_of(uid: str) -> list[str]`; `set_accounts(uid: str, ids: list[str]) -> list[str]` (unknown id → `coded(ValueError, "unknown_account")`; also clears the user's active account when it is no longer in `ids`)
  - `active_account(user: dict) -> str | None` (validated as in Global Constraints); `set_active(user: dict, account_id: str | None) -> str | None` (raises `coded(ValueError, "account_not_yours")`)
- Storage: `CREATE TABLE IF NOT EXISTS user_accounts (user_id TEXT NOT NULL, account_id TEXT NOT NULL, PRIMARY KEY (user_id, account_id))`; `users.active_account TEXT` via the existing `PRAGMA table_info` / `ALTER TABLE` pattern in `init()`; one-time grant guarded by `db.get_setting("accounts_granted_v1")`, then `db.set_setting("accounts_granted_v1", True)`.

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_scope.py` (use the `media` fixture pattern from `tests/test_posts.py`; create users with `users.create_user`, accounts with `accounts.create_account`):
  - `test_owner_sees_everything`: owner scope `.all` and `sees_job` true for a job with `account_id=None` and with any account.
  - `test_uploader_sees_only_held`: after `set_accounts(u, [A1])`, `sees_job` true for A1, false for A2 and for `None`.
  - `test_admin_sees_no_account_only_with_an_account`: admin with `[]` → `sees_job(None job)` false; with `[A1]` → true.
  - `test_matches_account_values`: for a held-A1 admin: `matches(s, jobA1, None)` and `"all"` true; `"none"` true only for the no-account job; `"A2"` false for every job.
  - `test_set_accounts_rejects_unknown`: `set_accounts(u, ["A9999"])` raises with code `unknown_account`.
  - `test_active_account_rules`: `set_active` to a held active account returns it; to an unheld one raises `account_not_yours`; to an inactive held one raises `account_not_yours`; `None` is allowed.
  - `test_active_account_falls_back_when_revoked`: active A1, then `set_accounts(u, [A2])` → `active_account(user)` is `None`.
  - `test_one_time_grant`: in a fresh DB create 2 accounts and an uploader, clear `accounts_granted_v1`, run `db.init()` → uploader holds both; create a second uploader, run `db.init()` again → the second holds none.
- [ ] **Step 2: Run** `cd backend; uv run pytest -q tests/test_scope.py` — expect failures (module missing).
- [ ] **Step 3: Implement** `scope.py` and the `db.py` schema/migration. The grant must run after the `users.active_account` column exists.
- [ ] **Step 4: Run** `uv run pytest -q tests/test_scope.py` — PASS; then the whole backend suite `uv run pytest -q` — no new failures.
- [ ] **Step 5: Commit** `backend/app/scope.py backend/app/db.py backend/tests/test_scope.py`.

### Task 2: One video at a time, me, members and moving a video

**Files:**
- Modify: `backend/app/main.py` (middleware `require_login`, `/api/me`, new `PUT /api/me/active-account`, `GET/PATCH /api/users`, `PUT /api/jobs/{jid}/account`, `MemberPatch`)
- Modify: `backend/app/access.py` (`("PUT", "/api/me/active-account", _r("AUT"))`)
- Modify: `backend/app/users.py` only if `list_users` needs the account ids joined
- Modify: `web/src/i18n/errors.ts` (codes `account_not_yours`, `unknown_account`)
- Test: `backend/tests/test_scope_routes.py`; adjust non-owner fixtures in `backend/tests/test_posts.py` (`login`/`uploader`/`uploader2`) and any other test file that breaks, by granting accounts with `scope.set_accounts`.

**Interfaces:**
- Consumes: Task 1 `scope_of`, `sees_job`, `accounts_of`, `set_accounts`, `active_account`, `set_active`.
- Produces:
  - Middleware: after the role check, when the route template contains `{jid}`, load the job (`db.get_job`) and when it exists but `not sees_job(scope_of(user), job)` answer `404` with `errors.body("job not found", "job_not_found")`. Also put `request.state.scope = scope_of(user)` for every logged-in API request.
  - `GET /api/me` adds `accounts: [{id, name, folder, active}]` (accounts the user holds; owner: all), `active_account: str | null`, `sees_no_account: bool`.
  - `PUT /api/me/active-account` body `{account_id: str | null}` → the same shape as `GET /api/me`.
  - `GET /api/users` rows gain `account_ids: list[str]`; `PATCH /api/users/{uid}` accepts `account_ids: list[str]` (owner only, as today).
  - `PUT /api/jobs/{jid}/account`: non-owner target must be an account they hold (else 400 `account_not_yours`); `account_id: null` only for the owner (else 400 `account_not_yours`).

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_scope_routes.py` (reuse `login`, `media`, `L`, `ready_job` fixtures from `tests/test_posts.py`):
  - `test_other_account_job_is_404_everywhere`: an uploader holding only A2 gets 404 `job_not_found` on `GET /api/jobs/{jid}`, `/api/jobs/{jid}/video`, `/api/jobs/{jid}/thumb/0`, `/api/jobs/{jid}/posts` for a job of A1; the owner gets 200 on `GET /api/jobs/{jid}`.
  - `test_no_account_job_hidden_from_uploader_shown_to_admin`: job with `account_id=None` → uploader (holding A1) 404, admin holding A1 200.
  - `test_me_carries_accounts_and_active`: uploader holding A1 → `accounts` ids `["A1"]`, `active_account` None, `sees_no_account` False; `PUT /api/me/active-account {"account_id": A1}` → 200 and `active_account == A1`; `{"account_id": A2}` → 400 code `account_not_yours`.
  - `test_owner_assigns_accounts`: owner `PATCH /api/users/{uid} {"account_ids": [A1, A2]}` → 200; `GET /api/users` shows `account_ids` for that user; unknown id → 400 `unknown_account`; an uploader calling it → 403.
  - `test_admin_moves_only_to_held_accounts`: admin holding A1: move a no-account job to A1 → 200; to A2 → 400 `account_not_yours`; to null → 400 `account_not_yours`; owner to null → 200.
- [ ] **Step 2: Run** `uv run pytest -q tests/test_scope_routes.py` — FAIL.
- [ ] **Step 3: Implement** the middleware check, `/api/me` fields, the new route + access rule, members fields and the move rules; add the two error codes to `web/src/i18n/errors.ts`.
- [ ] **Step 4: Run** the whole backend suite `uv run pytest -q`. Fix fixtures that act as non-owner by granting accounts (Global Constraints); all green.
- [ ] **Step 5: Commit** the files above.

### Task 3: Lists and counts follow the scope

**Files:**
- Modify: `backend/app/main.py` (`list_jobs`, `upload_list`, `list_accounts` route, `list_inputs`, `upload_inputs`, `list_products`, `get_events`, `recent_events`, `activity`, `files_list`, `files_thumb`, `files_raw`)
- Modify: `backend/app/posts.py` (`link_stats` / `with_link_stats` take the scope), `backend/app/db.py` (`done_counts` takes an optional set of visible job ids or account filter), `backend/app/events.py` (filtering), `backend/app/takes.py` (`new_takes` params gain `account_id`), `backend/app/files.py` (a `visible(scope, rel_path) -> bool` used by the three file routes)
- Test: `backend/tests/test_scope_lists.py`

**Interfaces:**
- Consumes: `request.state.scope` (Task 2), `scope.matches`, `scope.sees_account`, `scope.sees_job`.
- Produces:
  - `GET /api/jobs?account=` and `GET /api/upload?account=` follow the `account` rule; `upload_list` returns `accounts` = only accounts the user sees.
  - `GET /api/accounts`: owner unchanged; others only held accounts.
  - `GET /api/inputs`: takes in held account folders; loose takes in `input/` only when `scope.no_account`. Talent's own-takes rule stays on top.
  - `POST /api/inputs`: `account_id` must be held (owner: any active) else 400 `account_not_yours`; no `account_id` only for owner/admin (else 400 `pick_account`, the existing code).
  - `GET /api/products?account=`: `n_done` counts only visible jobs matching `account`; each link's `by_account` keeps only accounts the user sees (and, with an account id, only that one), and `posts` is the sum of what is kept.
  - Events (`/api/events`, `/api/events/recent`): an event whose `link` is `/jobs/<jid>` is kept only when that job is visible (a deleted job: owner only); `new_takes` kept when `params.account_id` is visible, or `params.account_id` absent and `params.account` names a visible account, or no account and `scope.no_account`; other kinds unchanged.
  - `/api/activity`: `running` and `queued` count only visible jobs.
  - Files: `files.visible(scope, rel)` — owner true; `input/<folder>/...` needs the folder's account visible; loose `input/x` needs `no_account`; `output/...` needs every job that uses the file (`_job_index`) to be visible, unknown files owner only; other roots unchanged. Listing drops invisible entries; `thumb`/`raw` answer 404.

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_scope_lists.py`:
  - `test_jobs_list_follows_scope_and_account_param`: jobs in A1, A2, none; uploader holding A1 → `/api/jobs` ids = A1's only; `?account=A2` → `[]`; owner `?account=none` → the no-account job only.
  - `test_member_without_accounts_sees_nothing`: uploader with `[]` → `/api/jobs`, `/api/upload` videos, `/api/inputs` all `[]`, status 200.
  - `test_upload_accounts_only_visible`: `/api/upload` `accounts` ids == held ids for an uploader.
  - `test_inputs_upload_needs_held_account`: uploader posting a take with A2 → 400 `account_not_yours`; with none → 400 `pick_account`; admin with none → 200.
  - `test_product_counts_follow_scope`: two reports on one link from A1 and A2; uploader holding A1 → that link `posts == 1`, `by_account` names only A1; owner `?account=A2` → `posts == 1`, only A2; product `n_done` counts only visible done jobs.
  - `test_events_hidden_for_other_accounts`: emit an `edit_done` with link `/jobs/<A2 job>`; uploader holding A1 does not get it from `/api/events/recent`; owner does.
  - `test_files_raw_other_account_404`: file at `input/<A2 folder>/x.mp4`; uploader holding A1 → `/api/files/raw?path=input/<A2 folder>/x.mp4` 404 and `/api/files?path=input` lists only the A1 folder.
- [ ] **Step 2: Run** `uv run pytest -q tests/test_scope_lists.py` — FAIL.
- [ ] **Step 3: Implement.** Filter in Python after loading (lists are ≤100k rows; keep the existing one-query-per-500 patterns). `done_counts` keeps its SQL and takes the visible ids.
- [ ] **Step 4: Run** the whole backend suite `uv run pytest -q` — green (grant accounts in fixtures as needed).
- [ ] **Step 5: Commit** the files above.

### Task 4: Web — active account in `me`, the picker, Members ticks

**Files:**
- Modify: `web/src/lib/api.ts` (`Me` gains `accounts: AccountBrief[]`, `active_account: string | null`, `sees_no_account: boolean`; `Member` gains `account_ids?: string[]`; `AccountBrief = Pick<Account, 'id' | 'name' | 'folder' | 'active'>`)
- Create: `web/src/lib/activeAccount.ts` (+ `activeAccount.test.ts`)
- Create: `web/src/components/AccountPicker.tsx`
- Modify: `web/src/App.tsx` (picker in the sidebar), `web/src/components/common.tsx` (`PageHeader`: picker on phones, `md:hidden`), `web/src/pages/Members.tsx` (owner ticks accounts per non-owner member), i18n (`web/src/i18n/shell.ts` for the picker, the Members strings in their existing file)

**Interfaces:**
- Consumes: Task 2 `GET /api/me`, `PUT /api/me/active-account`, `GET/PATCH /api/users` `account_ids`.
- Produces:
  - `activeAccount.ts`: `type AccountChoice = 'all' | 'none' | string`; `accountParam(choice: AccountChoice): string | null` (`'all'` → `null`, else the value); `pickerOptions(me: Pick<Me, 'accounts'>): AccountBrief[]` (active accounts only, by name); `useActiveAccount(): [AccountChoice, (c: Exclude<AccountChoice, 'none'>) => Promise<void>]` — reads `me.active_account ?? 'all'`, writes with `PUT /api/me/active-account` (`'all'` → `null`) and updates the `['me']` query cache, then invalidates `['jobs']`, `['upload']`, `['products']`, `['inputs']`.
  - `AccountPicker`: a Select showing "All my accounts" + `pickerOptions`; for a user with no accounts it shows the hint `t.shell.noAccountsYet` ("No accounts yet. Ask the owner to give you one." / "Belum punya akun. Minta owner menambahkan akun untukmu.") instead of a select. Owner sees "All accounts" wording (`t.shell.allAccounts`) instead of "All my accounts" (`t.shell.allMyAccounts`).
  - Members: for non-owner rows, a list of account checkboxes (all accounts from `useAccounts`) saved with `PATCH /api/users/{uid} {account_ids}`; owner rows show "All accounts".

- [ ] **Step 1: Write the failing tests** in `web/src/lib/activeAccount.test.ts`: `accountParam('all') === null`, `accountParam('none') === 'none'`, `accountParam('A1') === 'A1'`; `pickerOptions` drops inactive accounts and sorts by name.
- [ ] **Step 2: Run** `cd web; npm test` — FAIL.
- [ ] **Step 3: Implement** the lib, the picker (in the sidebar under the brand, and in `PageHeader` on phones), Members ticks, i18n in both blocks.
- [ ] **Step 4: Run** `npm test; npx tsc -b` — green.
- [ ] **Step 5: Commit** the files above.

### Task 5: Web — pages follow the active account

**Files:**
- Modify: `web/src/lib/jobFilters.ts` (`jobsQuery` gains `account: string | null` → `account=` in the URL and the key), `web/src/pages/Jobs.tsx`, `web/src/pages/Upload.tsx`, `web/src/pages/Dashboard.tsx`, `web/src/pages/Products.tsx` (or wherever `/api/products` is fetched), `web/src/pages/ProductDetail.tsx`, `web/src/components/products/ProductVideosDialog.tsx`, `web/src/pages/Jobs.tsx` `useJobs`, `web/src/pages/NewJob.tsx`, `web/src/pages/MyTakes.tsx`, `web/src/components/AccountSelect.tsx`
- Modify: `web/src/lib/activeAccount.ts` (+ test) for `defaultUploadAccount`
- Test: `web/src/lib/jobFilters.test.ts`, `web/src/lib/activeAccount.test.ts`

**Interfaces:**
- Consumes: Task 4 `useActiveAccount`, `accountParam`, `pickerOptions`.
- Produces:
  - Jobs and Upload: their account dropdown shows "All my accounts", each picker account, and "No account" when `me.sees_no_account`. Choosing `all` or an account calls the setter from `useActiveAccount` (sidebar follows); choosing `none` is page-local state that resets when the active account changes.
  - Every `/api/jobs`, `/api/upload`, `/api/products` request sends `account=` from the page's choice (`accountParam`); query keys include it. Dashboard uses the active account.
  - `defaultUploadAccount(me: Pick<Me, 'accounts' | 'active_account'>): string` — the active account when set and active; else the only active account when there is exactly one; else `''` (must pick). `AccountSelect` lists only `pickerOptions(me)` (owner: all active accounts, unchanged). NewJob and MyTakes start from `defaultUploadAccount`.

- [ ] **Step 1: Write the failing tests:** `jobFilters.test.ts` — `jobsQuery(null, null, '', 'A1')` url contains `account=A1` and the key contains `'A1'`; with `null` account the url is unchanged from today. `activeAccount.test.ts` — `defaultUploadAccount` cases: active set → it; none set + one account → that one; none set + two → `''`; active points at an inactive account → falls to the one-account rule.
- [ ] **Step 2: Run** `npm test` — FAIL.
- [ ] **Step 3: Implement** the pages.
- [ ] **Step 4: Run** `npm test; npx tsc -b` — green.
- [ ] **Step 5: Commit** the files above.

### Task 6: Docs and a live check

**Files:**
- Modify: `CLAUDE.md` (one line under Conventions: members see only their assigned accounts; owner assigns them on Members; the sidebar picker is the active account)

- [ ] **Step 1:** Add the CLAUDE.md line.
- [ ] **Step 2:** Rebuild `cd web; npm run build`; restart the dashboard (ask the owner first if a job is running); in the browser as the owner: the picker lists all accounts, switching it changes Jobs, Upload, Dashboard and a product's numbers; Members shows account ticks.
- [ ] **Step 3: Commit** `CLAUDE.md`.
