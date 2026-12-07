# Cut verdicts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reviewers judge every AI cut (right / wrong) and the clauses the AI held back
("AI ragu") on the job page; both verdicts are stored and scored by `cut-check`.

**Architecture:** Engine `cut_parts` splits cut runs per source decision and adds `by`, `rule`,
`verdict` and an `unsure` list; a new engine module `verdicts.py` stores `verdicts.json`; the
backend adds `POST /api/jobs/{jid}/verdicts`; the web `CutFixes` card gets verdict buttons,
an AI ragu section and a two-mode save button.

**Tech Stack:** Python 3.12 (uv, pytest, ruff), FastAPI, React + TypeScript (node:test).

**Spec:** `docs/superpowers/specs/2026-12-08-cut-verdicts-design.md`

## Global Constraints

- Copy in English and Indonesian (`web/src/i18n/jobDetail.ts`). Code and docs English.
- Pure engine functions take dicts and return JSON-serialisable dicts; files only in the CLI.
- The render never reads `verdicts.json`.
- Verdict match: overlap / shorter span >= 0.5, newest wins.

## Review Focus

- A part that was judged, then put back and re-rendered: it is no longer cut, so it disappears;
  the verdict stays in the file. Test: `cut_parts` with a verdict whose src is now kept lists no part.
- An AI ragu clause that is now cut by another rule or a hand cut must not show in `unsure`.
- Old `retakes.json` rejected items without `start`/`end`: rebuilt clause must match the stored
  text prefix, else skipped (never a wrong range).
- Hand and note parts get no verdict buttons (the reviewer's own cuts).
- Verdict save with an empty list or bad src (NaN, s > e) is refused with 422/400.

---

### Task 1: Engine cut_parts per decision, rule codes, unsure, verdicts

**Files:** Modify `engine/autoeditaff/handedit.py`, `engine/autoeditaff/retakes.py`,
`engine/autoeditaff/cli.py`; Create `engine/autoeditaff/verdicts.py`; Test
`engine/tests/test_handedit.py`, `engine/tests/test_verdicts.py`.

**Interfaces (produces):**
- `verdicts.overlap_share(a, b) -> float`, `verdicts.match(items, s, e, origin) -> dict | None`,
  `verdicts.merge(old: dict | None, new: list[dict], user: str, now: str) -> dict`.
- `cut_parts(..., verdicts: dict | None = None, clauses: list[dict] | None = None)` -> parts
  `{id, s, e, text, words, kind, sub, reason, by, rule, verdict}` in time order, plus
  `unsure: [{id, s, e, text, words, kind, reason, verdict}]`.
- `by` in `ai | rule | human`; `rule` code in `restarted | tried_again | reopened |
  blooper_words | dangling | rule | ""`.
- `retakes.plan_rules` rejected items gain `start, end, w0, w1, reason`; LLM kind `crew`.
- CLI `verdict-save --job --json FILE --user NAME` prints `{saved: n}`.

- [ ] Tests: per-decision split (two neighbouring retake drops -> two parts), rule code from
  "rule: same opening tried again in clause 4" -> `reopened`, `by` for LLM/rule/hand, verdict
  matched by overlap, unsure from rejected with and without stored start (rebuilt clauses),
  unsure skipped when already cut, `verdicts.merge` replaces an overlapping same-origin item.
- [ ] Implement, run `uv run pytest -q tests/test_handedit.py tests/test_verdicts.py`, ruff.
- [ ] Commit.

### Task 2: cut-check scores verdicts

**Files:** Modify `engine/autoeditaff/cutcheck.py`; Test `engine/tests/test_cutcheck.py`.

- [ ] Tests: `score_job(..., verdicts)` gives `right_cuts_lost` (right verdict now kept),
  `unsure_confirmed`, `by_kind` {kind: {right, wrong}} with a restore fix overlapping a wrong
  verdict counted once; `run()` includes jobs that have only `verdicts.json`.
- [ ] Implement, run tests, commit.

### Task 3: Backend verdicts endpoint

**Files:** Modify `backend/app/main.py`, `backend/app/access.py`; Test
`backend/tests/test_timeline_api.py`.

- [ ] `POST /api/jobs/{jid}/verdicts {items:[{src:[s,e], text, kind, by, origin, verdict}]}`:
  validates (1..200 items, finite s < e, origin cut|unsure, verdict right|wrong), writes a temp
  file in the job dir, runs `verdict-save` with the session user's name. Uploader role allowed.
- [ ] Tests: saves and passes user; 422 on a bad verdict; uploader allowed. Commit.

### Task 4: Web verdict rows, AI ragu, save

**Files:** Modify `web/src/lib/cutParts.ts`, `web/src/lib/cutParts.test.ts`,
`web/src/components/CutFixes.tsx`, `web/src/i18n/jobDetail.ts`.

- [ ] `context(words, part, n=5) -> {before: CPWord[], after: CPWord[]}`;
  `verdictItems(parts, unsure, judged) -> VerdictItem[]`; `Pending` gains
  `{kind:'cut', words, unsure?: id}`. Tests for both.
- [ ] Rows: time (tap = play), kind chip, AI/Aturan chip, struck-through text with context,
  reason (LLM text or i18n rule text), Benar / Salah (Salah = put back). Hand/note rows keep only
  Balikin. AI ragu section: Potong / Biarin. Footer: "x dari y dinilai", "Sisanya benar",
  save button: "Simpan & lanjut" when the video changes, else "Simpan penilaian" (stays).
- [ ] `npm test`, `npx tsc -b`, build. Commit.

### Task 5: Verify, merge, restart

- [ ] Browser check on the scratch MEDIA_ROOT at 375px and desktop: judge, save verdicts only,
  Salah + save re-renders, AI ragu Potong cuts. Full engine/backend/web tests.
- [ ] Merge into `dashboard`, rebuild web, restart the dashboard.

---

## Revision 2: paragraph review, Redo note removed (spec "Revision 2")

### Task R1: drop the Redo note path (backend + web)
- Delete `backend/app/note_reader.py`, `backend/app/fixmerge.py`, `tests/test_fixmerge.py`, `web/src/components/RedoNote.tsx`.
- `backend/app/main.py`: remove GET `/fixes`, POST `/fixes/propose`, POST `/fixes/apply`, DELETE `/fixes/proposal` and the activity `notes`; DELETE `/fixes/{fid}` returns `{"applied", "notes"}` from fixes.json.
- `access.py` / `events.py`: drop the note routes and the `note_failed` / `note_read` kinds.
- Verify: `cd backend; uv run pytest -q`.

### Task R2: paragraph helpers
- `web/src/lib/paragraph.ts`: `paragraph(d, minPause=3): Tok[]`, `partLook(p, verdict, restored)`, `keptBetween(words, a, b)`, `nextUnjudged(parts, verdictOf, from)`, `counts(parts, unsure, verdictOf, pending, restored)`, `takeClock(s, lang)`.
- Tests in `paragraph.test.ts` use the img-6303 case: the cut "aku" of the kept retry, a 9.7 s pause chip, a filler, an unsure clause.

### Task R3: `ParagraphReview` on the Edit review tab
- `web/src/components/ParagraphReview.tsx` replaces `CutFixes.tsx` (deleted) and JobDetail's `ReviewCard`; the review tab shows for done jobs with output and is the default tab for them.
- Panel kinds: AI part (play 2 s around, Benar / Salah, then the next unjudged cut scrolled into view), saved hand cut (Balikin), unsure clause (Potong / Biarin), kept word (seek, Putar dari sini, Potong ini; a second word makes a range), the reviewer's unsaved cut (Batal potong). The panel sticks above the phone's bottom nav.
- Verify: `cd web; npx tsc -b; npm test`; on a scratch server judge, put back, cut a range and save verdicts at 375 px.
