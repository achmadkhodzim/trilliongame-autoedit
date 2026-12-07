# Quick cut fixes on the job page

## Why

The reviewer who checks a finished edit is often not the person who filmed the take, so they
cannot know what the AI cut. Fixing a wrong cut today means opening the separate Fix timeline
page or writing a Redo note. The reviewer needs to see what was removed, put it back, or cut
something extra, right where they watch the video, then move on to the next one.

## Goals

- A "Cut by the AI" list next to the review bar on the job page. Each row shows the cut words,
  a short reason, a ▶ that plays the original take from 2 s before to 2 s after the cut, and a
  "Put back" toggle.
- "Cut this" while watching the finished video: pause, then the words around the playhead show
  as chips; tapping a word marks it for cutting.
- "Save & next": store the changes as timeline hand edits, start the re-render, open the next
  video to review. The job comes back to the review queue when its render is done.
- Works on phone and desktop.

## Non-goals

- No new edit model: the changes are ordinary timeline hand edits in `fixes.json`.
- No caption editing and no hook editing here (the Fix timeline page keeps those).
- Filler words ("eh", "emm") and pure-silence cuts are not listed.

## Approach

Picked: the engine computes the cut parts with reasons (new CLI `cut-parts`, no audio levels so
it is fast), the backend serves them (`GET /api/jobs/{jid}/cut-parts`), and the web saves through
the existing `POST /api/jobs/{jid}/timeline` with a target keep list. That endpoint already diffs
against the effective keep, merges via `handedit.merge`, queues a rebuild from `edl` that skips
the AI review once, and clears `ready` so the job re-enters the review queue.

Considered: a new save endpoint taking cut/put-back ranges. Rejected: it would duplicate
`timeline-save` for no gain, since the web already has the keep list from `cut-parts`.

## Design

**Engine (`handedit.cut_parts`)**: from the caption transcript, the EDL and fixes, build runs of
consecutive cut words (main segments only, the hook ignored). Each part: `{id, s, e, text,
words: [i...], kind, reason}` where `s`/`e` are the first word's start and the last word's end.
`kind` comes from the first source that overlaps the run, checked in this order:
`hand` (timeline hand cut), `note` (Redo-note cut), `restart`, `reopening`, `retake`/
`false_start`/`blooper`/`repeat` (retakes.json drops, by their kind), `review` (review.json
applied removals), `stutter`, `after_closing`, else `other`. Runs whose words are all fillers
(template's filler list/regex) are dropped. Parts are sorted by kind rank, then time; ranks:
restart, reopening, retake, false_start, review, blooper, repeat, stutter, after_closing, note,
hand, other. The CLI also returns `keep`, `duration`, and the words with `out` (finished-video
start, from `notefix.timeline`).

**Backend**: `GET /api/jobs/{jid}/cut-parts` runs the engine command (409 `no_cut_yet` without an
EDL), adds `preview` status and `busy`. Allowed for the same roles as `timeline-data`.

**Web**: `CutFixes` component in `JobDetail.tsx` area, under `ReviewBar` for done jobs with output.
- Starts making `preview.mp4` when mounted and the preview is not ready; polls until ready.
- ▶ plays the preview in a small inline player from `s - 2` to `e + 2`, then pauses.
- "Put back" toggles a part. Built (builder's call): put back and cut reuse the timeline
  editor's `restoreWords` / `cutWords`, so the words come back with the same padding and short
  pauses as on the Fix timeline page, never the whole long gap.
- "Cut this" button under the finished video: pauses it, maps the playhead to source words via
  `out`, shows kept words within ±3 s as chips. Tapped words are cut `[w.s, w.e]` (adjacent tapped
  words merge, gaps between them are cut too). They show in the list as "You cut" with Undo.
- "Save & next" (shown when anything is pending): target keep = keep ∪ put-backs − cuts, POST
  `/timeline`, toast, go to the next job in the review queue (same order as `ReviewBar`).
- While the job is queued/running the list is read-only with a "re-rendering" note.
- Copy in `web/src/i18n/jobDetail.ts`, English and Indonesian.

## Left to the builder

Exact layout and styling (follow the existing card/Badge components), test cases, the poll
interval for the preview.
