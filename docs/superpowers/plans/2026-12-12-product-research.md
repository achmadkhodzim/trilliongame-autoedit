# Riset produk + link tasks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An owner-only "Riset produk" page that filters every seller link by combined criteria with stats, potential, stale mark and sales trend, and turns picked links into video tasks that talents and uploaders see with self-counting progress.

**Architecture:** Store keeps a per-day history of Shopee numbers. Backend adds an owner-only flat link list (`GET /api/research/links`) and a `link_tasks` table with `/api/tasks` routes. The web app filters/sorts in a pure TS module, shows a table (desktop) or cards (phone), and a shared task list on Dashboard and Take saya.

**Tech Stack:** Python 3.12 + SQLite (`store/afstore`, `backend/app`, pytest), React 19 + TS + TanStack Query + Tailwind v4 + shadcn (`web/`, node --test via `npm test`).

**Spec:** `docs/superpowers/specs/2026-12-12-product-research-design.md`

## Global Constraints

- Owner only: research routes and task writes have no row in `access.RULES` (= owner only); `GET /api/tasks` is `_r("UT")`.
- Stale = numbers read more than 7 days ago. Default task target = 3.
- Potential = commission Rp × sold_month; commission Rp falls back to round(price × commission_pct / 100); `no_offer` → none.
- A video = distinct `posts.job_id`; `not_ok` posts don't count; only posts with `reported_at >= task.created`.
- History: one row per item per local day; the previous reading is the newest row from an earlier day.
- Strings in `web/src/i18n/research.ts` / `tasks.ts`, `en` shape + `id: typeof en`, pure TS.
- Don't touch or stage the owner's uncommitted files (engine/, .claude/skills/, ParagraphReview.tsx, i18n/jobDetail.ts, lib/cutParts*, lib/paragraph*). Stage by path only. Files UTF-8.

## Review Focus

- Links with no stats (TikTok, never read): any numeric filter excludes them; with no numeric filter they show with "—". Test in Task 4.
- An all-accounts task seen by a member who holds no account: still visible (account NULL). Test in Task 3.
- A task whose link was deleted: owner sees it with the snapshot title, members don't. Test in Task 3.
- Bad task input (target < 1, unknown link id, unknown account): 400 with a code, nothing saved. Test in Task 3.
- localStorage holding an old/garbled filter: falls back to defaults, page still opens. Test in Task 4.

---

### Task 1: Stats history in the store

**Files:**
- Modify: `store/afstore/schema.sql`, `store/afstore/products.py`
- Test: `store/tests/test_products.py`

**Interfaces:**
- Produces: `previous_stats(c) -> dict[str, tuple[dict[str, Any], float]]` (item_id → (data, at)); table `link_stats_history(item_id TEXT, day TEXT, data TEXT, at REAL, PRIMARY KEY(item_id, day))`.

- [ ] **Step 1: Write failing tests** (timestamps built with `time.mktime` at local noon so the day is stable):
  - `test_history_one_row_per_day`: two saves with sold_month on day 1 (12:00, 13:00) and one on day 2 → 2 history rows; day 1 row holds the 13:00 numbers.
  - `test_history_seeds_old_numbers`: save `{price: 1}` (no sold_month) at day 1 → no history; save `{sold_month: 500}` day 1 … then with old stats having sold_month 400 from day 1 and no history, a day-3 save writes day 1 (old) and day 3 rows.
  - `test_previous_stats_is_from_an_earlier_day`: days 1, 2, and 2-later → `previous_stats(c)["111"][0]["sold_month"]` is day 1's.
  - `test_history_ignores_older_capture`: a capture older than the newest history row adds/replaces nothing.
- [ ] **Step 2:** `cd store; uv run pytest -q tests/test_products.py` → FAIL.
- [ ] **Step 3:** Implement inside `save_item_stats` (same transaction): when `stats.get("sold_month") is not None`: if no history for the item and `old` has `sold_month`, insert old (day of old at); then upsert the merged row for the capture's day unless the capture `at` is older than the item's newest history `at`. Day = `time.strftime("%Y-%m-%d", time.localtime(at))`. `previous_stats` in SQL/Python: for each `link_stats` row, newest history row with `day < day(link_stats.at)`.
- [ ] **Step 4:** tests PASS; `uv run ruff check afstore tests` clean.
- [ ] **Step 5:** commit `store/afstore/schema.sql store/afstore/products.py store/tests/test_products.py`.

### Task 2: `GET /api/research/links` (owner only)

**Files:**
- Create: `backend/app/research_links.py`
- Modify: `backend/app/main.py` (route)
- Test: `backend/tests/test_research_links.py`

**Interfaces:**
- Consumes: `store.previous_stats`, `posts.link_stats(scope, account)`, `prod.list_products()`, Task 3's `tasks.open_for_links(account) -> dict[link_id, task]`.
- Produces: rows `{id, product_id, product_name, platform, url, seller, item_id, shop_id, active, created, image, item_title, stats, stats_at, prev_sold_month, prev_at, videos, posts, last_post, task}` (`task`: `{id, target, progress, account_id}` or null).

- [ ] **Step 1: Failing tests:** `test_owner_gets_flat_rows` (stats, prev_sold_month from history of an earlier day, videos from a reported post); `test_members_refused` (uploader, admin, talent → 403 via `real_auth` login fixture from `tests.test_posts`); `test_account_narrows_videos`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** `rows(scope, account) -> list[dict]` in `research_links.py`; route `@app.get("/api/research/links")` passing `request.state.scope`, `account`. No access row.
- [ ] **Step 4:** PASS. **Step 5:** commit.

(Build Task 3 before wiring `task` into rows; do Task 3 first if executing in order matters — the route test for `task` lives in Task 3.)

### Task 3: Link tasks

**Files:**
- Create: `backend/app/tasks.py`; Modify: `backend/app/db.py` (schema), `backend/app/access.py`, `backend/app/main.py`
- Test: `backend/tests/test_tasks.py`

**Interfaces:**
- Produces: table `link_tasks(id TEXT PK 'T0001', link_id, account_id NULL, target INT, note TEXT, title TEXT, product_name TEXT, created REAL, created_by TEXT, closed_at REAL NULL)`;
  `make(link_ids, target, account_id, note, by) -> list[dict]`, `update(tid, target=None, note=None) -> dict`, `delete(tid)`, `listing(scope, account, done, owner) -> list[dict]`, `open_for_links(account) -> dict[str, dict]`.
  Row: `{id, link_id, account_id, account_name, target, note, created, progress, done, closed_at, link: {url, platform, item_title, seller, image} | null, product: {id, name} | null, title, product_name}`.
- Routes: `GET /api/tasks?account=&done=` (UT + owner), `POST /api/tasks` `{link_ids, target, account_id, note}`, `PATCH /api/tasks/{tid}`, `DELETE /api/tasks/{tid}` (owner only).

- [ ] **Step 1: Failing tests:**
  - `test_progress_counts_distinct_videos_since_created`: one job posted to shopee+tiktok with the link after creation → 1; a post before creation → not counted; a `not_ok` post → not counted.
  - `test_account_task_counts_only_that_account` and `test_all_accounts_task_counts_any`.
  - `test_done_latches`: reach target → `done` and `closed_at` set; remove the link from the report → still done; PATCH target higher → reopened.
  - `test_make_again_updates_open_task` (same link + same account → one task, new target); all-accounts and one-account tasks stay separate.
  - `test_member_sees_held_and_all_accounts_open_only` (uploader holding A1 sees A1 + NULL tasks, not A2, not done ones); `test_talent_sees_tasks`; `test_admin_refused`; `test_member_cannot_write` (POST/PATCH/DELETE → 403).
  - `test_deleted_link_owner_only`; `test_bad_input` (target 0, unknown link, unknown account → 400 codes `task_target`, `task_link`, `task_account`).
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implement; `listing` sets `closed_at` the first time progress ≥ target; `access.RULES` gets `("GET", "/api/tasks", _r("UT"))`; next id via max existing `T####`.
- [ ] **Step 4:** `cd backend; uv run pytest -q tests/test_tasks.py tests/test_research_links.py` PASS, `uv run ruff check app tests` clean. **Step 5:** commit.

### Task 4: Web research logic (pure)

**Files:**
- Create: `web/src/lib/research.ts`, `web/src/lib/research.test.ts`, `web/src/i18n/research.ts`, `web/src/i18n/tasks.ts`; Modify: `web/src/i18n/index.ts`, `web/src/lib/api.ts` (types `ResearchLink`, `LinkTask`)

**Interfaces:**
- Produces: `type ResearchFilter = { q: string; platform: 'all'|'shopee'|'tiktok'; activeOnly: boolean; freshOnly: boolean; soldMin, videosMin, videosMax, pctMin, commissionMin, creatorsMax, priceMin, priceMax, ratingMin: number | null }`, `DEFAULT_FILTER`, `type ResearchSort = { by: 'sold_month'|'trend'|'revenue_month'|'price'|'commission_pct'|'commission'|'potential'|'creators'|'rating'|'videos'|'last_post'|'stats_at'; dir: 'asc'|'desc' }`, `commissionRp(l)`, `potential(l)`, `trend(l) -> { delta: number; pct: number | null } | null`, `isStale(l, now)`, `matches(l, f, now)`, `sortRows(rows, s)` (missing values last both ways), `untapped(f) -> ResearchFilter` (videosMax 0, sort potential desc), `loadState(raw: string | null) -> { filter, sort }`, `STALE_DAYS = 7`.

- [ ] **Step 1: Failing tests** for each: potential with Rp, with pct fallback, no_offer → null; trend null without prev; stale at 7d+1s; combined filter `soldMin 2000 + videosMin 1`; numeric filter excludes no-stats rows, empty filter keeps them; sort puts missing last for asc and desc; `loadState('garbage')` and `loadState('{"filter":{"soldMin":"x"}}')` → defaults.
- [ ] **Step 2:** `cd web; npm test` → FAIL. **Step 3:** implement. **Step 4:** PASS + `npx tsc -p tsconfig.app.json --noEmit`. **Step 5:** commit.

### Task 5: Research page, task list UI, nav

**Files:**
- Create: `web/src/pages/Research.tsx`, `web/src/components/research/ResearchFilters.tsx`, `web/src/components/research/ResearchTable.tsx` (table + phone cards), `web/src/components/research/MakeTasksDialog.tsx`, `web/src/components/research/OwnerTasks.tsx`, `web/src/components/tasks/TaskList.tsx`
- Modify: `web/src/App.tsx` (NAV `research` item, route, keep off phone tabs), `web/src/lib/roles.ts` (`'/research': ['owner']`), `web/src/i18n/shell.ts` (nav label — en "Product research", id "Riset produk"), `web/src/pages/Products.tsx` (owner-only header button to /research), `web/src/pages/Dashboard.tsx` (TaskList for owner/uploader), `web/src/pages/MyTakes.tsx` (TaskList for talent)

**Interfaces:**
- Consumes: Task 4 exports; `useActiveAccount`/`accountParam` for `account=`; query keys `['research', account]`, `['tasks', account, done]`.

- [ ] **Step 1:** build page: tabs Riset / Tugas; filters panel (collapsible on phone), "Belum digarap" button, result count, table with SortHead and checkboxes, phone cards with a sort select (`data-[size=default]:h-11`), sticky "N dipilih · Jadikan tugas"; state saved to localStorage key `research.state`.
- [ ] **Step 2:** TaskList on Dashboard/MyTakes (hidden when empty), copy-link for owner/uploader only.
- [ ] **Step 3:** `npm test`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run build` pass.
- [ ] **Step 4:** check in the browser at desktop and 375px (after the owner OKs a dashboard restart for the backend). **Step 5:** commit.
