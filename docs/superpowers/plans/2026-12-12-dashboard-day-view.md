# Dashboard day view Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Dashboard answers the owner's daily check at a glance: a live "Right now" strip, a day stepper, day tiles with a 14-day chart, what was waiting at the end of a past day, and a by-product table for the chosen day or range.

**Architecture:** One read-only server endpoint, `GET /api/daybook`, computes every number from the DB timestamps with one set of stage rules (the browser only has the newest 200 jobs, too few for past days). A small browser module types it and steps days. Dashboard components render it; the existing take queue, "Needs you", running queue, machine and recent parts stay.

**Tech Stack:** FastAPI + SQLite (backend/app, pytest), React 19 + TS + TanStack Query + Tailwind v4 (web, `node --test`).

**Spec:** `docs/superpowers/specs/2026-12-12-workflow-ux-design.md` (section 1 Stages and counts, section 2 Dashboard; build-order part 3).

## Global Constraints

- One stage model: Editing = job queued or running; Failed = failed; To review = done, not ready, no post; Ready to post = done, ready, no post on any platform; Shopee only / TikTok only / Posted both = done with posts. A video with any post counts as posted even if it was never marked ready (same order as `web/src/lib/videoStage.ts`).
- "Not OK" on TikTok (a `posts` row with `not_ok=1`) counts as handled for TikTok in stages, like `posts.upload_states`; it does NOT count as a post in "Posted" totals (like `uploadStats`).
- All counts respect the active account (`?account=`, sidebar picker) and the member's account scope (`request.state.scope`, `scope.where` / `scope.matches`).
- A video counts under its own product (`jobs.product_id`). "New takes" is account-level only: strip yes, by-product table no.
- Past days are rebuilt from `take_arrivals.first_seen/skipped`, `jobs.created/finished/ready`, `posts.reported_at`. Known gap, accepted: a re-run overwrites `finished`, deleted jobs vanish. No warning in the UI; say it in a code comment.
- Day tiles don't link out; the by-product rows expand to the videos instead. Live strip numbers each link to the filtered list.
- Bilingual: new strings in `en` and `id` of `web/src/i18n/dashboard.ts`. No new colours or fonts; chart colours stay `--chart-*`. Text ≥ 11px; phone touch targets ≥ 44px (`h-11 md:h-…`).
- Do not touch `web/src/i18n/jobDetail.ts`, `ParagraphReview.tsx`, `lib/cutParts.ts`, `lib/paragraph.ts` or their tests, or anything in `engine/` (the owner's uncommitted work).

## Review Focus

1. A day with no activity at all: tiles show 0, chart bars empty, by-product table shows an empty-state line, nothing crashes.
2. Stepping forward from today: › is disabled on today; ‹ from today lands on yesterday and the "Waiting at end of that day" block appears.
3. A video posted on TikTok as "not OK" only: in the strip it is "TikTok only", but it adds nothing to "Posted TikTok" for that day.
4. An uploader who holds only one account: every number (strip, tiles, table) counts only that account's jobs and takes.
5. A multi-day range (7 days): tiles and table cover the whole range; "then" (waiting at end) uses the end of the range; the stepper steps from the range's last day.

---

### Task 1: `GET /api/daybook` (server counts)

**Files:**
- Create: `backend/app/daybook.py`
- Modify: `backend/app/main.py` (one route next to the other `/api/...` list routes)
- Test: `backend/tests/test_daybook.py`

**Interfaces:**
- Produces: `GET /api/daybook?from=<epoch s>&to=<epoch s>&account=<id|all|none>` →
  ```
  { "now": Stages, "then": Stages | null,            # then = at `to`, only when to <= time.time()
    "totals": {"edited", "marked_ready", "shopee", "tiktok"},   # within [from, to)
    "days": [{"day": "YYYY-MM-DD", "edited", "shopee", "tiktok"}],  # 14 local days ending on the day of (to - 1)
    "products": [ {"product_id": str|null, "product_name": str|null,
                   "edited", "shopee", "tiktok", "to_post_now", "to_post_then": int|null,
                   "videos": [{"id", "video_id", "n_thumbs", "chosen_thumb", "updated", "upload_state"}]} ] }
  Stages = {"new_takes","editing","to_review","failed","ready","shopee_only","tiktok_only","both"}
  ```
- In `daybook.py`: `stages_now(s: Scope, account: str | None) -> dict[str, int]`, `stages_at(t: float, s, account) -> dict[str, int]`, `totals(frm: float, to: float, s, account) -> dict[str, int]`, `per_day(to: float, s, account, n: int = 14) -> list[dict]`, `by_product(frm, to, s, account) -> list[dict]`, `daybook(frm, to, s, account) -> dict` (assembles the response).

Rules (the plan's one decision the code can't infer):
- Jobs in scope: `scope.where(s, account)` over `jobs.account_id`. Posts count through their job (the job's account and product), like the Upload list.
- `stages_now`: from current `jobs.status`, `jobs.ready` and the set of platforms with a `posts` row (any row, `not_ok` included). `new_takes` = `takes.list_takes()` items with `scope.matches(s, t, account)`, `jobs == 0`, not skipped (same as the dashboard's take queue).
- `stages_at(t)`: a job exists if `created <= t`. Posted platforms = posts with `reported_at <= t`. Then, in order: any posted platform → shopee_only / tiktok_only / both; `status == 'failed'` and `finished <= t` → failed; `finished` is null or `> t` → editing (skip `status == 'canceled'`); `ready` set and `<= t` → ready; else → to_review (only for jobs whose status now is `done`). `new_takes` at t: `take_arrivals` rows for takes still listed by `takes.list_takes()` in scope, with `first_seen <= t`, `skipped` null or `> t`, and no job for that take (`takes.rel(jobs.video)`) created `<= t`.
- `totals`: edited = jobs `status='done'` with `finished` in `[frm, to)`; marked_ready = `ready` in range; shopee / tiktok = posts with `not_ok = 0` and `reported_at` in range, per platform.
- `per_day`: same three numbers per local calendar day (server local time, the same PC the browser runs on), 14 days ending on the day containing `to - 1`.
- `by_product`: one row per `jobs.product_id` (null = no product) that has an edited job or a counted post in range; `to_post_now` = that product's jobs in stage `ready` now; `to_post_then` = in stage `ready` at `to` when `to <= now`, else null; `videos` = the jobs edited or posted in range, newest first, at most 24, with `upload_state` from `posts.upload_states`. Sorted by `edited + shopee + tiktok` desc, then name.

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_daybook.py`, using the fixtures style of `backend/tests/test_posts.py` (`media` fixture, `db.insert_job(...)`, `db.update_job(...)`, direct `INSERT INTO posts` with explicit `reported_at`). Fixed clock: day D = local midnight of 2026-12-10; `T = D + 86400`.

```python
def test_stages_now_buckets_one_job_each():
    # j1 queued, j2 failed, j3 done not ready, j4 done ready no post, j5 done + shopee post,
    # j6 done + tiktok not_ok post only, j7 done + both posts
    assert daybook.stages_now(ALL, None) == {"new_takes": 0, "editing": 1, "to_review": 1, "failed": 1,
        "ready": 1, "shopee_only": 1, "tiktok_only": 1, "both": 1}

def test_totals_skip_tiktok_not_ok():
    # j6's tiktok not_ok post reported inside the range adds nothing; j5's shopee post adds 1
    t = daybook.totals(D, T, ALL, None)
    assert t["shopee"] == 1 and t["tiktok"] == 0

def test_stages_at_rebuilds_the_end_of_a_past_day():
    # job finished on D at noon, marked ready on D+1: at end of D it was "to_review"
    assert daybook.stages_at(T, ALL, None)["to_review"] == 1
    assert daybook.stages_at(T, ALL, None)["ready"] == 0

def test_post_after_the_moment_is_not_counted_then():
    # shopee post reported on D+2: at end of D the job was "ready", now it is "shopee_only"
    assert daybook.stages_at(T, ALL, None)["ready"] == 1

def test_by_product_rows_and_videos():
    rows = daybook.by_product(D, T, ALL, None)
    assert rows[0]["product_id"] == "P0001" and rows[0]["edited"] == 2
    assert [v["id"] for v in rows[0]["videos"]] == ["j2", "j1"]   # newest first

def test_per_day_has_14_days_ending_on_the_last_day():
    days = daybook.per_day(T, ALL, None)
    assert len(days) == 14 and days[-1]["day"] == "2026-12-10"

def test_route_respects_account(owner_client):
    # jobs on accounts A and B; ?account=A counts only A
    r = owner_client.get(f"/api/daybook?from={D}&to={T}&account={A}")
    assert r.status_code == 200 and r.json()["totals"]["edited"] == 1

def test_then_is_null_for_a_range_ending_in_the_future(owner_client):
    r = owner_client.get(f"/api/daybook?from={int(time.time())-60}&to={int(time.time())+3600}")
    assert r.json()["then"] is None

def test_empty_day_is_all_zero():
    b = daybook.daybook(D - 30 * 86400, D - 29 * 86400, ALL, None)
    assert b["totals"] == {"edited": 0, "marked_ready": 0, "shopee": 0, "tiktok": 0} and b["products"] == []
```
(`ALL` = a `Scope` that sees every account; build it the way `backend/tests/test_scope.py` does.)

- [ ] **Step 2: Run to see them fail**

Run: `cd backend; uv run pytest tests/test_daybook.py -q`
Expected: FAIL (module `app.daybook` not found).

- [ ] **Step 3: Implement `backend/app/daybook.py`** with the functions and rules above (plain SQL through `db.conn()`; one query per table, grouped in Python, fine at a few thousand jobs). Comment the known past-day gap at `stages_at`.

- [ ] **Step 4: Add the route in `backend/app/main.py`**: `@app.get("/api/daybook")` `def get_daybook(request: Request, account: str | None = None, frm: float = Query(alias="from"), to: float = Query(...)) -> dict`, returning `daybook.daybook(frm, to, request.state.scope, account)`. Reject `to <= frm` or a span over 93 days with `errors.http(400, ..., "bad_range")`.

- [ ] **Step 5: Run tests and lint**

Run: `cd backend; uv run pytest -q; uv run ruff check app tests`
Expected: all pass, ruff clean.

- [ ] **Step 6: Commit**

```bash
git add backend/app/daybook.py backend/app/main.py backend/tests/test_daybook.py
git commit -m "Daybook endpoint: live stages, a past day's backlog, day totals and per product"
```

---

### Task 2: Browser module, strings, Upload tab from the URL

**Files:**
- Create: `web/src/lib/daybook.ts`, `web/src/lib/daybook.test.ts`
- Modify: `web/src/lib/api.ts` (types only, next to `UploadVideo`), `web/src/i18n/dashboard.ts`, `web/src/pages/Upload.tsx` (initial tab only)

**Interfaces:**
- Consumes: Task 1's response shape.
- Produces (in `lib/daybook.ts`): types `Stages`, `DayTotals`, `DayRow`, `ProductDay`, `DayVideo`, `Daybook` mirroring Task 1 exactly; `useDaybook(range: Range, account: string): UseQueryResult<Daybook>` (query key `['daybook', range.from, range.to, account]`, `refetchInterval: 30000`, account passed as `?account=` the way `useUploadList` passes it); `stepDay(c: RangeChoice, now: number, dir: -1 | 1): RangeChoice`; `canStepForward(c: RangeChoice, now: number): boolean`; `pickDay(day: string, now: number): RangeChoice` (a bar click).
- Strings (en + id) in `dashboard.ts`: `rightNow` group `strip.{newTakes, editing, toReview, failedNote(n), ready, shopeeOnly, tiktokOnly}`, `onADay`, `prevDay`, `nextDay`, `edited`, `markedReadyN(n)`, `postedShopee`, `postedTiktok`, `last14`, `waitingThen`, `byProduct`, `col.{product, edited, shopee, tiktok, toPost, toPostThen}`, `noActivity`, `noProductRow`. Indonesian: match Upload/Jobs wording where it exists (e.g. "Perlu direview", "Siap, belum diposting").
- Upload: `?state=<StateTab>` sets the initial tab when `isStateTab` accepts it (the strip links use it).

`stepDay` rules: work from the range's last day (`rangeFor(c, now).to - 1`), move one local day by `dir`, never past today. Landing on today → `{ preset: 'today' }`, on yesterday → `{ preset: 'yesterday' }`, else `{ preset: 'custom', start: d, end: d }`.

- [ ] **Step 1: Write the failing tests** in `web/src/lib/daybook.test.ts` (style of `uploadState.test.ts`; `now` = 2026-12-12 15:00 local):

```ts
test('back from today is yesterday', () => assert.deepEqual(stepDay({ preset: 'today' }, now, -1), { preset: 'yesterday' }))
test('back from yesterday is a custom single day', () => assert.deepEqual(stepDay({ preset: 'yesterday' }, now, -1), { preset: 'custom', start: '2026-12-10', end: '2026-12-10' }))
test('forward from today stays today', () => assert.deepEqual(stepDay({ preset: 'today' }, now, 1), { preset: 'today' }))
test('forward from the day before yesterday is yesterday', () => assert.deepEqual(stepDay({ preset: 'custom', start: '2026-12-10', end: '2026-12-10' }, now, 1), { preset: 'yesterday' }))
test('a 7-day range steps from its last day', () => assert.deepEqual(stepDay({ preset: '7d' }, now, -1), { preset: 'yesterday' }))
test('cannot step forward on today', () => { assert.equal(canStepForward({ preset: 'today' }, now), false); assert.equal(canStepForward({ preset: 'yesterday' }, now), true) })
test('a bar click picks that day', () => assert.deepEqual(pickDay('2026-12-12', now), { preset: 'today' }))
```

- [ ] **Step 2: Run to see them fail** — `cd web; node --test src/lib/daybook.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `lib/daybook.ts`, the types, the strings and the Upload `?state=` read (use `useSearchParams`; only the initial value).
- [ ] **Step 4: Verify** — `cd web; node --test src/lib/daybook.test.ts; npx tsc -p tsconfig.app.json --noEmit; npm test; npm run lint` → all pass, no new lint warnings.
- [ ] **Step 5: Commit**

```bash
git add web/src/lib/daybook.ts web/src/lib/daybook.test.ts web/src/lib/api.ts web/src/i18n/dashboard.ts web/src/pages/Upload.tsx
git commit -m "Daybook client: types, day stepping, strings; Upload opens a tab from ?state="
```

---

### Task 3: Dashboard: Right-now strip, day stepper, tiles, 14-day chart, waiting-then

**Files:**
- Create: `web/src/components/dashboard/DayBars.tsx` (moved out of `Dashboard.tsx`, plus `onPick?: (day: string) => void` and `selected?: string` highlight), `web/src/components/dashboard/NowStrip.tsx`, `web/src/components/dashboard/DayView.tsx` (header + tiles + charts + waiting-then)
- Modify: `web/src/pages/Dashboard.tsx`

**Interfaces:**
- Consumes: `useDaybook`, `stepDay`, `canStepForward`, `pickDay`, types and strings from Task 2; `useRangeChoice('dashboard-range')`, `rangeFor`, `rangeLabel`, `DateRangePicker` as today.
- Produces: `<NowStrip stages={Stages} />`; `<DayView book={Daybook | undefined} choice={RangeChoice} onChoice={(c) => void} />`. Task 4 renders its table below `DayView`.

Layout, top to bottom (the spec's order):
1. `PageHeader`.
2. **NowStrip**: 6 tiles (2 columns on phones, 6 on wide screens): New takes → `#take-queue` (the TakeQueue card gets `id="take-queue"`); Editing → `/jobs?filter=active`; To review (with "n failed" note when > 0) → `/jobs?filter=review`; Ready to post → `/upload?state=ready`; Shopee only → `/upload?state=shopee`; TikTok only → `/upload?state=tiktok`. Whole tile is the link, ≥ 44px tall.
3. TakeQueue, "Needs you", Now (running / up next) and Machine: unchanged.
4. **DayView** header: `‹` (aria `prevDay`), the range label, `›` (aria `nextDay`, disabled when `!canStepForward`), and the existing `DateRangePicker` chips.
5. Tiles: Edited (hint `markedReadyN`), Posted Shopee, Posted TikTok (with the `--chart-shopee/tiktok` swatches), from `book.totals`.
6. Two `DayBars` side by side (stacked on phones), "last 14 days" ending on the chosen day: edits per day (`--chart-done`) and posts per day (Shopee + TikTok stacked). Clicking a bar calls `onChoice(pickDay(day, now))`; the chosen day is highlighted.
7. **Waiting at end of that day** (only when `book.then` is not null): the same 6 numbers as the strip (no links), labelled with the day.
8. Keep below: the Edits stats row (raw → final, cut out, time per edit), "Who posted where", "Recently finished".
Remove (now covered by the strip, tiles and Task 4's table): the "Review" tiles section, the "Uploads" tiles, the old full-range "Edits per day" / "Posts per day" charts and the "Finished edits per product" bars, plus strings only they used.

- [ ] **Step 1: Move `DayBars`** to its own file with `onPick` / `selected`; Dashboard still builds. Run `npx tsc -p tsconfig.app.json --noEmit` → clean.
- [ ] **Step 2: Build `NowStrip` and `DayView`** and wire them into `Dashboard.tsx` as above; remove the replaced sections.
- [ ] **Step 3: Verify** — `cd web; npx tsc -p tsconfig.app.json --noEmit; npm test; npm run lint` → clean, no new warnings.
- [ ] **Step 4: Commit**

```bash
git add web/src/components/dashboard web/src/pages/Dashboard.tsx web/src/i18n/dashboard.ts
git commit -m "Dashboard: right-now strip, day stepper, day tiles, 14-day charts, waiting at end of day"
```

---

### Task 4: Dashboard: by-product table for the chosen day

**Files:**
- Create: `web/src/components/dashboard/ProductDayTable.tsx`
- Modify: `web/src/pages/Dashboard.tsx` (render it under `DayView`)

**Interfaces:**
- Consumes: `ProductDay`, `DayVideo` from Task 2; `book.then !== null` tells whether to show "then".
- Produces: `<ProductDayTable rows={ProductDay[]} past={boolean} />`.

- Columns: product (photo `/api/products/{id}/photo` + name linking to `/products/<id>`; null product → `noProductRow`, no link), Edited, Shopee, TikTok, Still to post (`to_post_now`), and when `past`: Then (`to_post_then`). Sortable by each number (reuse `SortHead`), default as the server sends.
- Tapping a row (or its chevron button, ≥ 44px on phones) opens it underneath: its `videos` as 9:16 thumbnails (`jobThumbUrl`) with the V-id and post state (filled Shopee / TikTok pill = posted, like `JobBar`'s pills), each a `Link` to `/jobs/<id>`. One row open at a time.
- Phones: the table becomes cards (product line, then the numbers as small labelled values), same expand.
- Empty: `noActivity` line.

- [ ] **Step 1: Build the component** and render it under `DayView`.
- [ ] **Step 2: Verify** — `cd web; npx tsc -p tsconfig.app.json --noEmit; npm test; npm run lint` → clean.
- [ ] **Step 3: Commit**

```bash
git add web/src/components/dashboard/ProductDayTable.tsx web/src/pages/Dashboard.tsx web/src/i18n/dashboard.ts
git commit -m "Dashboard: by-product table for the chosen day, rows open to their videos"
```

After Task 4 the controller builds (`npm run build`), restarts nothing (the backend route needs a dashboard restart: only when no job runs or is queued and no Chrome helper Update data run is in progress, and only with the owner's go-ahead), and checks the page in the browser pane on PC and phone widths.
