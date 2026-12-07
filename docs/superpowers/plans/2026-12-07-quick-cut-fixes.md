# Quick cut fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reviewer puts back or cuts parts of an edit from the job page; saving re-renders and the job returns to the review queue.

**Architecture:** Engine `handedit.cut_parts` lists cut speech runs with a kind; CLI `cut-parts`; backend `GET /api/jobs/{jid}/cut-parts` and `GET /api/jobs/{jid}/preview/status`; web `CutFixes` card under `ReviewBar` saves through the existing `POST /api/jobs/{jid}/timeline`.

**Tech Stack:** Python 3.12 (pytest), FastAPI, React + TanStack Query (vitest).

**Spec:** `docs/superpowers/specs/2026-12-07-quick-cut-fixes-design.md`

## Global Constraints

- Hand edits stay `"by": "timeline"` items; no new fixes format.
- UI copy in `web/src/i18n/jobDetail.ts`, `en` and `id` with the same keys.
- New routes allowed for the same roles as `timeline-data` (`access._JOBS`).
- Never read media; tests use fake JSON only.

## Review Focus

- Job with no `retakes.json` / `review.json` / `silences.json` (old jobs): `cut_parts` still lists runs, kind `other`.
- Cut run made only of fillers: not listed.
- Job queued/running: list is read-only, save disabled (server also 409s).
- Preview `no_source` (take deleted): ▶ hidden, put back still works.
- Put back + cut on the same words: the newest pending action wins in the target keep (cuts applied after put-backs, as the server does).

---

### Task 1: Engine `cut_parts` + CLI

**Files:** Modify `engine/autoeditaff/handedit.py`, `engine/autoeditaff/cli.py`; Test `engine/tests/test_handedit.py`

**Produces:** `cut_parts(transcript, edl, fixes, retakes, review, fillers, duration, wording_plan=None) -> dict` returning `{duration, keep, out_offset, words: [{i,w,s,e,kept,out}], parts: [{id,s,e,text,words,kind,reason}]}`. `KINDS_RANK` tuple. CLI `autoeditaff cut-parts --job J`.

- [ ] Tests: `test_cut_parts_lists_speech_runs_with_kind` (restart words → kind `restart`, drop → its kind, hand cut → `hand`), `test_cut_parts_skips_fillers_and_ranks` (filler-only run absent; restart sorted before stutter), `test_cut_parts_without_sources_is_other`.
- [ ] Implement: words from `notefix.timeline(caption transcript, edl)`; runs = consecutive `kept=False` words; source ranges from hand cuts, note cuts, retakes restarts/drops/word_drops/stutters (word indices → times via `trim.all_words(transcript)`), review `issues[].src`; kind = best by assignment order hand, note, restart, reopening, retake, false_start, blooper, repeat, script, review, stutter, after_closing, other; display order by `KINDS_RANK`.
- [ ] CLI command reads optional files; run tests; commit.

### Task 2: Backend routes

**Files:** Modify `backend/app/main.py`, `backend/app/access.py`; Test `backend/tests/test_timeline_api.py`

- [ ] Tests: `test_cut_parts_needs_a_cut` (409), `test_cut_parts_runs_engine_and_adds_state` (calls `["cut-parts","--job","j1"]`, response has `preview`, `busy`), `test_preview_status` (state `no_source`).
- [ ] Implement both GET routes, add access rows; run tests; commit.

### Task 3: Web

**Files:** Create `web/src/lib/cutParts.ts`, `web/src/lib/cutParts.test.ts`, `web/src/components/CutFixes.tsx`; Modify `web/src/pages/JobDetail.tsx`, `web/src/i18n/jobDetail.ts`

**Produces:** `targetKeep(keep, restores, cuts, duration)`, `restoreRange(part)`, `cutRanges(words, picked: Set<number>)`, `wordsNear(words, t, span=3)`.

- [ ] Tests for the four pure functions (put back adds `[s-0.1,e+0.1]`; cut of adjacent picked words is one range padded ≤0.08 into the gaps; target applies cuts after put-backs; `wordsNear` only kept words with `out` within ±3 s).
- [ ] `CutFixes`: query cut-parts (key `['cut-parts', id, job.updated]`), auto-start preview when state `none`, poll preview status every 2 s while `making`; rows with ▶ (plays preview `s-2`→`e+2`), toggle; "Cut this" pauses the finished video (ref passed from `JobDetail`) and shows chips; "Save & next" posts `{keep}` and goes to next in queue (shared `useReviewQueue` hook extracted from `ReviewBar`).
- [ ] i18n en/id; `npm run build` + `npx vitest run`; commit.

### Task 4: Verify in the browser (desktop + 375 px), fix, commit.
