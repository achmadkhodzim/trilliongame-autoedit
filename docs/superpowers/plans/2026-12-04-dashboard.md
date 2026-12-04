# Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Dashboard home page (needs-you, now, stats, charts, recent) that replaces the Activity page.

**Architecture:** Frontend only. Pure stat functions in `web/src/lib/dashboard.ts` (no imports except types, so Node can run a check script on them); Activity's live components move to a shared module; a new `Dashboard.tsx` page composes them. Data from the existing `/api/jobs` and `/api/inputs`.

**Tech Stack:** React 19 + Vite, TanStack Query, Tailwind v4, radix-ui, lucide-react, sonner. No test runner in web: pure functions are checked with a Node script (Node 26 strips TS types); pages with `tsc` + build + browser.

**Spec:** docs/superpowers/specs/2026-12-04-dashboard-design.md

## Global Constraints

- UI copy in English.
- No backend change; no new npm dependency; charts are hand-made SVG/CSS (read the `dataviz` skill before writing chart code).
- `/` = Dashboard, `/jobs` = Jobs list, `/jobs/:id` unchanged, `/activity` redirects to `/`.
- Menu order: Dashboard, Jobs, Files, +, Products, Templates, Settings.
- "Last 7 days" stats; "14 days" edits-per-day chart; inputs re-checked about every 15 s.
- Last Dashboard visit kept in `localStorage['dash.seen']` (seconds, like `modified`).

## Review Focus

- Empty data (no jobs, empty input folder): every card renders a calm empty state, no NaN / "Infinity" / divide-by-zero.
- Jobs with missing stats (failed, needs_product, CLI-imported without started/finished): excluded from averages, not counted as 0.
- First visit (no `dash.seen`): no toast storm and not 42 "new" badges; first visit sets the mark and shows no badge.
- A take renamed/deleted between polls: counts update, no stale toast.
- Days with no edits still appear as empty bars (14 bars always), local time zone days.

---

### Task 1: Pure stats module

**Files:**
- Create: `web/src/lib/dashboard.ts`
- Test: scratch `check-dashboard.ts` (Node), not committed

**Interfaces:**
- Produces:
  - `newTakes(inputs: InputVideo[], seen: number | null): { unedited: InputVideo[]; fresh: InputVideo[] }` — unedited = `jobs === 0`, newest first; fresh = unedited with `modified > seen` (empty when `seen` is null).
  - `weekStats(jobs: Job[], now: number): { done: number; rawSec: number; finalSec: number; cutPct: number | null; avgEditSec: number | null }` — done jobs with `finished >= now - 7d`; raw/final from `stats.duration_in/out` (only jobs that have both); `avgEditSec` over jobs with `started` and `finished`.
  - `perDay(jobs: Job[], now: number, days = 14): { day: string; label: string; done: number; failed: number }[]` — exactly `days` entries oldest→newest, local dates, keyed on `finished ?? updated`.
  - `perProduct(jobs: Job[]): { name: string; n: number }[]` — done jobs grouped by `product_name`, descending.

- [ ] Step 1: write the check script asserting: empty inputs → `{unedited: [], fresh: []}`; `seen=null` → fresh empty; `weekStats([], now)` → done 0, cutPct null, avgEditSec null; `perDay([], now).length === 14`; a done job finished today lands in the last bucket; a job without `stats` is skipped in raw/final sums.
- [ ] Step 2: run `node check-dashboard.ts` → fails (module missing).
- [ ] Step 3: implement the four functions.
- [ ] Step 4: run again → all checks print OK.

### Task 2: Shared live components, routes, menu

**Files:**
- Create: `web/src/components/jobActivity.tsx` (moved from `pages/Activity.tsx`: `useNow`, `useTimeline`, `RunningCard`, `StepList`, `StepIcon`)
- Delete: `web/src/pages/Activity.tsx`
- Modify: `web/src/App.tsx` (NAV, routes, redirect, Dashboard badge), `web/src/pages/JobDetail.tsx` (back links → `/jobs`), `web/src/pages/NewJob.tsx` (after several jobs → `/jobs`), `web/src/pages/Jobs.tsx` (`?filter=attention` selects the "Needs attention" filter)

- [ ] Step 1: move the components; export them.
- [ ] Step 2: NAV `{ '/', Dashboard, LayoutDashboard, end }`, `{ '/jobs', Jobs, Clapperboard }`; `<Route path="/activity" element={<Navigate to="/" replace />} />`.
- [ ] Step 3: `npx tsc --noEmit -p .` clean.

### Task 3: Dashboard page

**Files:**
- Create: `web/src/pages/Dashboard.tsx`
- Modify: `web/src/App.tsx` (route `/`, badge count on the Dashboard nav item from `newTakes(...).fresh.length`, toast "New take: <name>" when a fresh take appears while the app is open)

Cards: Needs you (new takes with *Review* → `/files?path=input`, *Edit all* → `/new` with `state.videos` = unedited names; needs-link and failed counts → `/jobs?filter=attention`; "All caught up" when all zero), Now (RunningCard for running jobs, next 3 queued + count, ResourceMonitor), Stats (4 tiles from `weekStats`), Charts (`perDay` stacked bars done/failed, `perProduct` horizontal bars), Recently finished (last 6 done with `jobThumbUrl`). Opening the Dashboard stores `dash.seen = now` when leaving the page (so the "new" marks stay visible while looking).

- [ ] Step 1: read the `dataviz` skill.
- [ ] Step 2: build the page; `npx tsc --noEmit -p .` clean; `npm run build`.
- [ ] Step 3: browser check: cards render with real data; empty states; badge appears after copying a file into input is NOT done (no media writes) — instead verify by clearing `dash.seen` to an older time in localStorage.

### Task 4: Step timings in job detail

**Files:**
- Modify: `web/src/pages/JobDetail.tsx` — Overview Status card gets a collapsible "Step timings" (useTimeline + StepList) for non-running jobs.

- [ ] Step 1: add it; tsc + build; browser check on a done job.
- [ ] Step 2: commit all tasks; whole-branch review by a fresh reviewer.
