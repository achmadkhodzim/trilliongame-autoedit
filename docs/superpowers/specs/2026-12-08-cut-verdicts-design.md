# Cut verdicts: judge every AI cut on the job page

Revises `2026-12-07-quick-cut-fixes-design.md` (built and merged into `dashboard` as 4a01075).

## Why

Today a reviewer only leaves a trace when the AI got a cut wrong (77 fix items across 26 jobs).
The AI made about 480 cut decisions on the same 76 jobs: 286 clause drops, 93 restarts,
75 stutters, 26 word drops. Nobody records which of those were right, so `cut-check` can only
learn from mistakes and never knows which cuts are safe. A friend's tool asks the reviewer to
judge every cut as right or wrong. We want the same here, so every correct cut also becomes data.

## Goals

- Every AI cut with speech is a row: timestamp (tap to play the take from 2 s before to 2 s
  after), kind chip, the sentence around it with the cut words struck through, a one-line reason,
  and two buttons: "Benar, potong" / "Salah, balikin".
- Both verdicts are stored. "Salah" also puts the words back on save (same as Balikin today).
- Clauses the AI wanted to cut but the rules held back are shown as "AI ragu" rows; the reviewer
  can cut them ("Potong") or leave them ("Biarin"). Both answers are stored.
- A "Ngomong ke kru" kind for a talent talking to the crew.
- `cut-check` scores against confirmed-correct cuts too.
- "Potong ini" stays as it is, for cuts the AI missed.

## Non-goals

- No confidence number: the LLM gives none and the rules are yes/no. A made-up percent would
  mislead. Each row says instead whether the AI or a rule made the cut.
- No boundary editing ("Ubah") here. The Fix timeline page keeps that.
- Rejected review.json proposals are left out (215 on 76 jobs, mostly "dangling" seam
  complaints such as "the sentence is not cut off here"). They are about joins, not speech to cut.
- Filler words and pure silence are still not listed.

## Approaches (where the verdicts live)

1. **Picked: `verdicts.json` in the job work dir**, written by a new engine module. It sits
   next to `fixes.json`, the render never reads it, and `cut-check` already walks the work dirs.
2. Store "right" as a new item kind in `fixes.json`. Rejected: `handedit.merge` and the render
   read every item there, and fixes.json is "what the human changed". A no-op kind invites bugs.
3. A table in the backend SQLite. Rejected: the engine (cut-check) could not read it, and the
   project keeps pipeline data as JSON per job.

## Design

**Rows, one per AI decision.** `handedit.cut_parts` today merges neighbouring cut words into one
run, so one row can hold a restart and a retake (median 2 rows per job, max 13). A row now splits
where the source decision changes, so each verdict judges one decision. Rows are in time order,
as you watch, no longer often-wrong first. Each part gains:
- `ctx_before` / `ctx_after`: up to 5 neighbouring source words (kept or not).
- `by`: `"ai"` (LLM drop, with its reason) or `"rule"`.
- `reason`: rule reasons are turned into short Indonesian text, not blanked. For example
  "rule: same opening tried again in clause 14" becomes "Dibuka ulang di detik 25,1".
- `verdict`: the stored verdict for this part, if any (see matching below).

**AI ragu.** `retakes.json` `rejected` holds the clauses the LLM wanted to drop that the evidence
rule refused: 89 on 76 jobs, in 38 jobs, median 1, max 9. Today it stores only the clause id, the
kind and 60 characters of text. From now on `plan_rules` also stores `start`, `end`, `w0`, `w1`
and the LLM reason. For older jobs the clauses are rebuilt with `retakes.clauses` and the
template's settings, and kept only when the text still matches. `cut_parts` returns them as
`unsure: [{id, s, e, text, words, kind, ctx_before, ctx_after, verdict}]`. "Potong" cuts the
words on save like "Potong ini" does. "Biarin" changes nothing in the video.

**Ngomong ke kru.** Add `crew` to the retakes LLM kinds (prompt line plus schema enum). It needs
the same evidence as `blooper`: blooper words or a tiny clause. A crew line without that evidence
lands in AI ragu, which is where a human should judge it. Label: "Ngomong ke kru". Old saved LLM
answers have no `crew`, so `cut-check` replays are unchanged. Run `cut-check` before and after
anyway.

**verdicts.json** (engine `verdicts.py`, CLI `verdict-save --job <id> --json <file>`):
```json
{"items": [{"src": [12.34, 13.9], "text": "dan why back home ini", "kind": "retake",
            "by": "ai", "origin": "cut", "verdict": "right", "user": "rina", "at": "2026-12-08T10:00:00"}]}
```
`origin` is `cut` (an AI cut) or `unsure` (an AI ragu row). `verdict` is `right` or `wrong`.
For an unsure row, `right` means "the AI was right, cut it". A new verdict replaces an old one
whose `src` overlaps it by half or more. A part shows the newest verdict that overlaps it by half
or more, so verdicts survive a re-render that shifts the cut a little.

**Backend.** `POST /api/jobs/{jid}/verdicts {items}` runs `verdict-save`. Same roles as
`cut-parts`. `cut-parts` passes the verdicts through.

**Web (`CutFixes`).** Row sketch:
```
detik 22,9 ▶  [Ulang kalimat] [AI]
… cocok banget buat ~~dan why back home ini~~ tipikal wangi …
Dibuka ulang di detik 25,1
[✓ Benar, potong]   [✗ Salah, balikin]
```
Under the list, an "AI ragu (2)" section with the same rows and buttons "Potong" / "Biarin".
Footer: "3 dari 7 dinilai", a "Sisanya benar" button that marks every unjudged AI cut right
(not the AI ragu rows), and the save button.
- Save always posts the verdicts first. If anything changes the video (Salah, Potong on an AI
  ragu row, "Potong ini" cuts) it then posts `/timeline` and goes to the next job, as today
  ("Simpan & lanjut"). With verdicts only, the button reads "Simpan penilaian". It saves and
  stays, and the reviewer marks the job ready in the review bar as usual.
- Judging is optional. An unjudged row stores nothing.
- Copy in `web/src/i18n/jobDetail.ts`, English and Indonesian.

**cut-check.** `score_job` also reads `verdicts.json`:
- `right_cuts_lost`: AI cuts judged right that the replay no longer cuts (a rule change broke a
  good cut).
- `unsure_confirmed`: AI ragu rows judged right, i.e. the evidence rule held back a good cut.
- `by_kind`: per kind counts of right, wrong (wrong verdicts plus restore fixes, counted once),
  and how often each kind is right.
`--save-baseline` keeps working as it does.

## Left to the builder

Exact styling, the Indonesian wording of rule reasons, test cases, and how the "Sisanya benar"
undo works.
