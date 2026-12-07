# Upload and Jobs Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Search and date filters on Upload and Jobs, counts on every Jobs tab, reporting from the video page once ready ("Ready, post now"), and product-page videos in a pop-up.

**Architecture:** Pure filter/search/range logic lives in `web/src/lib/*.ts` with `node --test` unit tests; pages consume it. Upload filters its already-complete list in the browser. Jobs sends `since` / `until` / `q` to `GET /api/jobs`, which drops the 200 cap when any is given. One shared report piece (`ReportButtons` + `PostBox`) is used by the Upload page, the video page and the product pop-up, all opening the existing `ReportPanel`.

**Tech Stack:** React 19 + Vite + TanStack Query + Radix/shadcn + Tailwind (web), FastAPI + SQLite (backend), pytest, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-07-upload-jobs-flow-design.md`

## Global Constraints

- Upload stays its own page and the uploader's task list; never merged into Jobs.
- Upload and Jobs date pickers default to **"All time"**; each remembers its own choice in this browser (`upload-range`, `jobs-range`). The Dashboard's picker is unchanged (no "All time", default 7 days).
- Upload's date filter uses `ready_at` (day marked ready); Jobs' uses `created`. Videos with no `ready_at` show only under "All time".
- Search: case-insensitive; matches video title (file name without extension), video ID, product name, cover title, account name. Not remembered across visits.
- `GET /api/jobs` without `since`/`until`/`q` behaves exactly as today (newest 200, or every edit of `?product=`). Talent's own-takes restriction always applies.
- `ReportPanel` behaviour (fields, seller-link picking, limits) is unchanged.
- Every new UI string exists in both English and Indonesian (`web/src/i18n/*.ts`).
- Phones: 44px tap targets (`h-11 md:h-10`); filter rows wrap; the search box takes a full row on narrow screens.
- Admin is read-only on jobs: in the product pop-up, admin gets thumbnail, title, status, account only, and the app makes no call to `/api/jobs/{id}`, `/video`, `/download`, `/ready`, `/posts`, or `/api/upload` for admin.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A ready-but-unposted video whose `ready_at` is null (ready cleared by a re-run, still has a report) must still appear on Upload under "All time" and disappear under any other range, never crash. Test in Task 3.
2. Search typed as `v0012`, `  VEST  ` or two words in any order (`vest akun`) should match `V0012` / "Vest" / product "Vest" on account "Akun 1". Tests in Task 3 (web) and Task 2 (server).
3. Range bounds: an edit created exactly at `until` is excluded, one at `since` included, so "Yesterday" and "Today" never both show the same edit. Test in Task 2.
4. Jobs search together with the Product chip: the server must apply both `product` and `q`. Test in Task 2.
5. On the video page, a ready video with no account shows the "needs an account" notice, not report buttons, and a report saved from the video page shows up as posted on the Upload page without a reload. Steps in Task 6.

## Files

| File | Responsibility |
|---|---|
| `web/src/lib/dateRange.ts` (modify) | `'all'` preset, `LIST_PRESETS`, `listRange()` |
| `web/src/components/DateRangePicker.tsx` (modify) | `presets` prop; `useRangeChoice` options |
| `backend/app/jobsearch.py` (create) | `filter_jobs()`: date range + word search over job rows |
| `backend/app/main.py` (modify `list_jobs` ~L462) | `since`, `until`, `q` params |
| `web/src/lib/listSearch.ts` (create) | `matchesSearch()`, `filterUploads()` |
| `web/src/lib/jobFilters.ts` (create) | Jobs tab filter, counts, query key/url |
| `web/src/components/SearchBox.tsx` (create) | text input with × clear |
| `web/src/pages/Jobs.tsx` (modify) | counts, search, date picker, `useJobs` signature |
| `web/src/components/upload/ReportButtons.tsx` (create) | buttons moved out of `Upload.tsx` |
| `web/src/pages/Upload.tsx` (modify) | search, date picker, no-match empty state |
| `web/src/components/upload/PostBox.tsx` (create) | `useUploadRow()` + buttons + `ReportPanel` for one video |
| `web/src/pages/JobDetail.tsx` (modify `ReviewBar` ~L655) | "Ready, post now", PostBox in ready box |
| `web/src/components/VideoPanel.tsx` (create) | pop-up body for one video |
| `web/src/components/products/ProductVideosDialog.tsx` (create) | list pop-up with Done/All, steps into `VideoPanel` |
| `web/src/pages/ProductDetail.tsx` (modify) | rows and buttons open the pop-ups |
| `web/src/i18n/{shell,common,upload,jobDetail,products}.ts` (modify) | new strings, both languages |

## New strings (exact copy)

| Key | English | Indonesian |
|---|---|---|
| `shell.range.presets.all` | All time | Semua waktu |
| `common.searchVideos` | Search video, ID, product, account | Cari video, ID, produk, akun |
| `common.clearSearch` | Clear search | Hapus pencarian |
| `upload.noMatch` | No videos match | Tidak ada video yang cocok |
| `upload.noMatchBody` | Try another search or date range. | Coba kata kunci atau tanggal lain. |
| `jobDetail.readyPostNow` | Ready, post now | Siap, posting sekarang |
| `jobDetail.reportWhere` | Report where it's posted | Laporkan di mana diposting |
| `products.detail.videosDone` | Done | Selesai |
| `products.detail.videosAll` | All | Semua |
| `products.detail.openFullPage` | Open full page | Buka halaman lengkap |
| `products.detail.allVideos` | All videos | Semua video |

---

### Task 1: "All time" preset and a list-aware date picker

**Files:**
- Modify: `web/src/lib/dateRange.ts`, `web/src/components/DateRangePicker.tsx`, `web/src/i18n/shell.ts`
- Test: `web/src/lib/dateRange.test.ts` (create)

**Interfaces:**
- Produces:
  - `type Preset = 'all' | 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'custom'`
  - `const LIST_PRESETS: Preset[] = ['all', 'today', 'yesterday', '7d', '30d', 'month', 'custom']` (`PRESETS` unchanged, no `'all'`)
  - `listRange(c: RangeChoice, now: number): Range | null`: `null` for `'all'`, else `rangeFor(c, now)`
  - `useRangeChoice(key: string, opts?: { fallback?: RangeChoice; presets?: Preset[] }): [RangeChoice, (c: RangeChoice) => void]`: defaults `{ preset: '7d' }` / `PRESETS` (Dashboard call unchanged); a saved preset not in `opts.presets` falls back
  - `DateRangePicker({ value, onChange, presets = PRESETS })`

- [ ] **Step 1: Write failing tests** in `dateRange.test.ts` (style of `dashboard.test.ts`, `NOW = new Date(2026, 11, 6, 15, 30).getTime() / 1000`):
  - `listRange({ preset: 'all' }, NOW) === null`
  - `listRange({ preset: 'today' }, NOW)` deep-equals `rangeFor({ preset: 'today' }, NOW)`
  - `LIST_PRESETS[0] === 'all'` and `!PRESETS.includes('all')`
  - `presetLabel('all', 'en') === 'All time'`, `presetLabel('all', 'id') === 'Semua waktu'`
- [ ] **Step 2:** `cd web; npm test` → new tests FAIL (`listRange` not exported).
- [ ] **Step 3: Implement** the interfaces above; add `all` to both `presets` blocks in `i18n/shell.ts`.
- [ ] **Step 4:** `npm test` → all PASS; `npx tsc -b` → no errors (Dashboard still compiles).
- [ ] **Step 5: Commit** `web: "All time" date preset for list pages`

---

### Task 2: `GET /api/jobs` takes `since`, `until`, `q`

**Files:**
- Create: `backend/app/jobsearch.py`
- Modify: `backend/app/main.py` (`list_jobs`, ~L462)
- Test: `backend/tests/test_job_list.py` (create; fixtures as in `tests/test_posts.py`: `media`, `login`, `owner`, `L`)

**Interfaces:**
- Produces:
  - `filter_jobs(jobs: list[dict[str, Any]], since: float | None, until: float | None, q: str | None, account_names: dict[str, str], cover_titles: dict[str, str]) -> list[dict[str, Any]]`. Keeps `since <= created < until` (each bound optional). `q` is lowercased and split on whitespace; every word must occur in the lowercased haystack of: `Path(video).stem`, `video_id`, `product_name`, `account_names[account_id]`, `cover_titles[product_id]`. Order kept.
  - `GET /api/jobs?product=&since=&until=&q=`: if any of `since`, `until`, `q` (non-blank) is given, rows come from `db.list_jobs(100000, product)` and pass through `filter_jobs`; else unchanged. `cover_titles` built from the product list (`{p["id"]: p.get("cover_title") or ""}`).

- [ ] **Step 1: Write failing tests** (insert jobs with `db.insert_job(id=..., video=..., status="done", created=...)`):
  - `test_range_bounds`: jobs created at 100, 200, 300; `?since=100&until=300` → ids for 100 and 200 only.
  - `test_range_not_capped`: 205 jobs created 1..205; `?since=0&until=1000` returns 205; no params returns 200.
  - `test_search_words_any_order_case`: job video `take.mp4`, video_id `V0012`, product_name `Vest`, account "Akun 1"; `?q=v0012`, `?q=%20%20VEST%20%20`, `?q=akun%20vest` each return it; `?q=celana` returns `[]`.
  - `test_search_matches_cover_title`: product with `cover_title` "Rompi Adem"; its job is found by `?q=rompi`.
  - `test_search_with_product`: two products' jobs both match `q=take`; `?product=<P>&q=take` returns only P's.
  - `test_no_params_unchanged`: same ids and order as before the change for `GET /api/jobs` and `?product=`.
- [ ] **Step 2:** `cd backend; uv run pytest tests/test_job_list.py -q` → FAIL.
- [ ] **Step 3: Implement** `filter_jobs` in `app/jobsearch.py` and the params in `list_jobs` (`since: float | None = None, until: float | None = None, q: str | None = None`).
- [ ] **Step 4:** `uv run pytest -q; uv run ruff check app tests` → all PASS, clean.
- [ ] **Step 5: Commit** `backend: /api/jobs filters by date range and search words`

---

### Task 3: Pure list helpers for search, Jobs tabs and the jobs query

**Files:**
- Create: `web/src/lib/listSearch.ts`, `web/src/lib/jobFilters.ts`
- Test: `web/src/lib/listSearch.test.ts`, `web/src/lib/jobFilters.test.ts`

**Interfaces:**
- Consumes: `Range`, `inRange` from `dateRange.ts`; `jobTitle`, `Job`, `UploadVideo` from `api.ts`.
- Produces:
  - `matchesSearch(fields: (string | null | undefined)[], q: string): boolean`: same word rule as the server (blank `q` → true).
  - `filterUploads(videos: UploadVideo[], q: string, range: Range | null): UploadVideo[]`: fields `jobTitle(v), v.video_id, v.product_name, v.cover?.title, v.account_name`; with a range keeps `inRange(v.ready_at, range)`.
  - `JOB_FILTERS = ['all', 'active', 'review', 'ready', 'done', 'failed'] as const`; `type JobFilter`
  - `jobMatches(j: Job, f: JobFilter): boolean`: the exact rules now inline in `Jobs.tsx` L72-84 (active = running|queued; review = done && !ready; ready = done && ready; failed = failed|canceled|needs_product).
  - `tabCounts(jobs: Job[]): Record<JobFilter, number>`
  - `jobsQuery(product: string | null | undefined, range: Range | null, q: string): { key: unknown[]; url: string }`: no product/range/blank q → `{ key: ['jobs'], url: '/api/jobs' }`; product only → `['jobs', { product }]` (today's key); otherwise `['jobs', { product: product ?? null, since, until, q: q.trim() }]` with URL params `product`, `since`, `until`, `q` set only when present.

- [ ] **Step 1: Write failing tests**:
  - `matchesSearch(['take', 'V0012', 'Vest', null, 'Akun 1'], 'v0012')`, `'  VEST  '`, `'akun vest'` → true; `'celana'` → false; `''` → true.
  - `filterUploads`: three videos with `ready_at` yesterday / today / `null`; `range = rangeFor({ preset: 'today' }, NOW)` → only today's; `range = null` → all three (Review Focus 1).
  - `tabCounts` on one job per status (running, queued, done-not-ready, done-ready, failed, canceled, needs_product) → `{ all: 7, active: 2, review: 1, ready: 1, done: 2, failed: 3 }`.
  - `jobsQuery(null, null, ' ')` → key `['jobs']`, url `/api/jobs`; `jobsQuery('P1', null, '')` → key `['jobs', { product: 'P1' }]`; `jobsQuery('P1', { from: 10, to: 20 }, 'vest')` → url contains `product=P1`, `since=10`, `until=20`, `q=vest`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement** both files.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `web: list search, Jobs tab counts and jobs query helpers`

---

### Task 4: Jobs page: counts on every tab, search, date picker

**Files:**
- Create: `web/src/components/SearchBox.tsx`
- Modify: `web/src/pages/Jobs.tsx`, `web/src/i18n/common.ts`

**Interfaces:**
- Consumes: Task 1 (`DateRangePicker`, `useRangeChoice`, `LIST_PRESETS`, `listRange`), Task 3 (`JOB_FILTERS`, `jobMatches`, `tabCounts`, `jobsQuery`).
- Produces:
  - `SearchBox({ value, onChange, placeholder, className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string })`: search icon, `<Input type="search">`, × button (aria-label `common.clearSearch`) shown when non-empty.
  - `useJobs(product?: string | null, filter?: { range: Range | null; q: string })` (still exported from `pages/Jobs.tsx`; existing callers pass nothing or a product and keep today's query key). Polling rule unchanged.

- [ ] **Step 1:** Replace the inline filter and `count` in `Jobs.tsx` with `jobMatches` / `tabCounts` over `inAccount`; every tab label renders `${label} (${n})` (always, including 0).
- [ ] **Step 2:** Add `SearchBox` (full row below `md`, placeholder `common.searchVideos`) and `DateRangePicker presets={LIST_PRESETS}` with `useRangeChoice('jobs-range', { fallback: { preset: 'all' }, presets: LIST_PRESETS })`. Debounce the search text 300 ms before it reaches `useJobs`; recompute `listRange(choice, Date.now() / 1000)` per render.
- [ ] **Step 3:** `npm test; npx tsc -b; npm run lint` → clean.
- [ ] **Step 4: Check in the app** (`powershell -ExecutionPolicy Bypass -File scripts\dashboard.ps1 -Rebuild`, or `npm run dev`): Done and Needs attention show counts; "Yesterday" lists only yesterday's edits; typing an old video ID under "All time" finds it; Product chip + search together narrow both.
- [ ] **Step 5: Commit** `web: Jobs page counts on every tab, search and date picker`

---

### Task 5: Upload page: search and date picker

**Files:**
- Create: `web/src/components/upload/ReportButtons.tsx`
- Modify: `web/src/pages/Upload.tsx`, `web/src/i18n/upload.ts`

**Interfaces:**
- Consumes: Task 1, Task 3 (`filterUploads`), Task 4 (`SearchBox`).
- Produces: `ReportButtons({ v, lit, onReport }: { v: Pick<UploadVideo, 'posts'>; lit: Platform | null; onReport: (p: Platform) => void })` plus exported `TAP`, moved verbatim from `Upload.tsx` (with `TO_REPORT`, `REPORTED`, `PLATFORMS`).

- [ ] **Step 1:** Move `ReportButtons` and its constants into `components/upload/ReportButtons.tsx`; `Upload.tsx` imports them. No visual change.
- [ ] **Step 2:** Filter row order: `SearchBox` (grows; full row on phones), account select, status select (default still "Ready"), `DateRangePicker presets={LIST_PRESETS}` with `useRangeChoice('upload-range', { fallback: { preset: 'all' }, presets: LIST_PRESETS })`. Shown rows = `sortUploads(filterUploads(data.videos, q, listRange(choice, now)), ...)`.
- [ ] **Step 3:** When the server list is non-empty but the filtered list is empty, show `Empty` with `upload.noMatch` / `upload.noMatchBody`; otherwise today's empty state.
- [ ] **Step 4:** `npm test; npx tsc -b; npm run lint` → clean. In the app: search "V00" narrows; "Today" shows only videos marked ready today; report flash and sorting still work.
- [ ] **Step 5: Commit** `web: Upload page search and date picker`

---

### Task 6: Report from the video page ("Ready, post now")

**Files:**
- Create: `web/src/components/upload/PostBox.tsx`
- Modify: `web/src/pages/JobDetail.tsx` (`ReviewBar`), `web/src/i18n/jobDetail.ts`

**Interfaces:**
- Consumes: Task 5 (`ReportButtons`), existing `ReportPanel`, `NeedsAccount`.
- Produces:
  - `useUploadRow(jobId: string): { video: UploadVideo | undefined; limits: Record<Platform, number | null> | undefined; isLoading: boolean }`: `useQuery({ queryKey: ['upload', 'all', 'all'], queryFn: () => api.get<UploadList>('/api/upload') })`, finds the row by id. The key shares the `['upload']` prefix, so `ReportPanel`'s save and the Upload page's refresh keep both in step.
  - `PostBox({ job }: { job: Pick<Job, 'id' | 'account_id'> })`: no `account_id` → `<NeedsAccount />`; row not loaded yet → nothing; else caption `jobDetail.reportWhere`, `ReportButtons`, and `ReportPanel` for the picked platform (`onSaved` invalidates `['upload']` and `['jobs']`).

- [ ] **Step 1:** Build `PostBox.tsx`.
- [ ] **Step 2:** In `ReviewBar`, change the mutation to take `{ ready: boolean; stay?: boolean }`; `goNext()` runs only when `ready && !stay`. When `next` exists, add a full-width outline button `jobDetail.readyPostNow` below the "Ready → next" / Skip row that calls `mark.mutate({ ready: true, stay: true })`. With no `next`, the existing "Mark ready" already stays.
- [ ] **Step 3:** In the `job.ready` box, render `<PostBox job={job} />` between the title line and the "Next to review" button.
- [ ] **Step 4:** `npx tsc -b; npm run lint` → clean. In the app, as owner: "Ready → next" still advances; "Ready, post now" stays and shows the buttons; saving a Shopee report turns the button solid, and the Upload page shows the video as Shopee without a reload. A ready video with no account shows the needs-account notice (Review Focus 5).
- [ ] **Step 5: Commit** `web: report posts from the video page; "Ready, post now" keeps you on the video`

---

### Task 7: Product page videos in a pop-up

**Files:**
- Create: `web/src/components/VideoPanel.tsx`, `web/src/components/products/ProductVideosDialog.tsx`
- Modify: `web/src/pages/ProductDetail.tsx`, `web/src/i18n/products.ts`

**Interfaces:**
- Consumes: `useJobs(productId)` (Task 4), `PostBox` (Task 6), `DownloadButton`, `StatusBadge`, `Thumb`, `jobThumbUrl`, `useMe`, shadcn `Dialog`.
- Produces:
  - `VideoPanel({ job, onBack }: { job: Job; onBack?: () => void })`: dialog body. Header: back arrow (when `onBack`, label `products.detail.allVideos`), title + video ID, `StatusBadge`, account name. Owner/uploader: `<video controls src={`/api/jobs/${job.id}/video`}>` (9:16, max-height ~60dvh), `DownloadButton` (or `NeedsAccount`), a Mark ready / Undo button (`POST /api/jobs/{id}/ready`, invalidates `['jobs']` and `['job', id]`), `PostBox` once `job.ready`, and a `Link` to `/jobs/{id}` labelled `products.detail.openFullPage`. Admin: thumbnail only, no actions, no link.
  - `ProductVideosDialog({ productId, initial, open, onOpenChange }: { productId: string; initial: 'done' | 'all'; open: boolean; onOpenChange: (o: boolean) => void })`: Done/All toggle (`products.detail.videosDone` / `videosAll`, using the existing `Segmented` component), rows like today's `Videos` list (thumb, title, video ID · account · date, status); clicking a row swaps the dialog body to `VideoPanel` with `onBack` returning to the list (same toggle state).

- [ ] **Step 1:** Build `VideoPanel.tsx`.
- [ ] **Step 2:** Build `ProductVideosDialog.tsx`.
- [ ] **Step 3:** In `ProductDetail.tsx`: each `Videos` row becomes a button opening a `Dialog` with `VideoPanel`; the "N videos" button opens `ProductVideosDialog` with `initial="done"`; "See all N" opens it with `initial="all"`. Neither navigates.
- [ ] **Step 4:** `npx tsc -b; npm run lint; npm test` → clean. In the app as owner: a row plays in the pop-up, Mark ready then report works, "Open full page" goes to the video. "N videos" opens on Done with that many rows. As admin (a test admin user): the pop-up shows the thumbnail only, and the browser network log shows no 403 from `/api/jobs/...` or `/api/upload`.
- [ ] **Step 5: Commit** `web: product page videos open in a pop-up`

---

### Task 8: Whole-branch check

- [ ] **Step 1:** `cd backend; uv run pytest -q; uv run ruff check app tests` → PASS, clean.
- [ ] **Step 2:** `cd web; npm test; npm run build; npm run lint` → PASS, clean.
- [ ] **Step 3:** In the app, run the Review Focus list 1-5 once end to end, as owner and as uploader; note anything not checked.
