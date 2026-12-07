# Cut rules tuned from the user's hand fixes

## Why
The user fixes wrong AI cuts by hand on the timeline (or with a Redo note). An audit of every
`fixes.json` (23 jobs, 59 fixes, 2026-12-07) shows the AI over-cuts: 48 put-backs vs 12 cuts.
Most put-backs trace to a few rules in `retakes.py` / `trim.py`. Fixing those rules means fewer
videos need fixing at all, and the reviewer quick-fix list (next project) gets shorter.

| Cause of a put-back | n | Examples |
|---|---|---|
| Rule "dangling words before a long pause" (`plan_rules`, `false_start`) | 12 | "01," "02," "03," / "Ini 22N," "ini 21C" / "glutathione, fish collagen," — items named while showing the product |
| `restarts()` on a deliberate repeat | 12 | "serum spray dari WARDAH ini adalah serum spray yang…", "pencerah alami … dibandingkan bahan pencerah alami lainnya", "Sudah bisa … Bahkan sudah bisa …" |
| Edge too tight / soft word lost by trim (no rule drop) | 14 | last word "sekarang", "nah", "Bahkan", "tapi elegan", short pauses put back |
| LLM / stutter drop of a single word | 8 | "panah", "botolan botolan", "gitu", "ini" |
| `_BLOOPER` regex hit on "salah" | 1 | "tapi jangan salah pilih ya" |
| Rule "same opening tried again" (`reopenings`) | 2 | img-6315 lost its first 11.9 s |

The 12 hand cuts are mostly failed tries the AI never saw repeated ("Ada jasmine Ada",
"aku pegang di,"). Out of scope here; the reviewer catches those by ear.

## Goals
- A repeatable check that replays the cut rules on the existing jobs and scores them against
  the user's fixes, so every rule change is measured, not guessed.
- Rule changes that put back most of the 48 wrongly cut ranges without dropping cuts the user
  accepted.

## Non-goals
- Catching the missed cuts (the 12 hand cuts).
- Changing the LLM prompt or switching retakes to `mode: script`.
- Any web/backend change (that is the reviewer quick-fix project).

## Anti-goals
- A rule change that brings back real retakes/bloopers the user was happy to lose. The check must
  report AI cuts that used to be cut and no longer are, so the user can listen to them.
- Tuning numbers to these 23 jobs only (no per-job special cases).

## Approaches
- **Replay check + targeted rule fixes (picked).** Deterministic, shows before/after numbers,
  each fix is a small readable change with a unit test.
- Let the LLM decide every cut (`retakes.mode: script`). Rejected: not repeatable, costs an LLM
  call per try, and the rules it would replace are the cheap, testable part.
- Learn thresholds automatically from the fixes. Rejected: 59 samples is too few; it would
  overfit and be hard to reason about.

## Design
### 1. Replay check (`autoeditaff cut-check`)
- Reads each job under `MEDIA_ROOT/work/` that has `fixes.json`, `transcript.json`,
  `retakes.json`, `probe.json`. Audio is only touched through the engine's own
  `media.detect_silences` / `media.audio_levels` on `audio16k.wav`, exactly like the trim step;
  nothing but JSON comes out.
- Re-runs the rule part of the cut on the saved transcript. The LLM's clause drops are taken from
  the saved `retakes.json` (drops whose reason does not start with `rule:`) so the replay is
  deterministic and free.
- Scores against the hand fixes:
  - put-backs still cut (lower is better), and which rule cut them;
  - hand cuts still kept (expected to stay high; reported only);
  - **changed AI cuts**: ranges with speech that the old rules cut, the user did not touch, and the
    new rules keep. Listed with job, take time and text so the user can listen.
- Writes `MEDIA_ROOT/cut_check.json` and prints a short summary.

### 2. Rule fixes (each with a unit test on synthetic words)
1. **Dangling words**: drop a 1-2 word clause before a long pause only when its content words
   come back in the next clauses (a false start is retried). A clause ending in a comma is a list
   item and stays.
2. **`restarts()`**: a repeated 2-word opening is a restart only when the second try goes on like
   the first (shared words right after), for short spans too. A first try that ends a sentence or
   is followed by a different continuation ("ini adalah serum spray yang…") stays.
3. **`_BLOOPER`**: "salah", "lupa", "maaf" count only as a short clause of their own or
   next to "eh"/"bentar"/"ulang" ("eh salah"), not inside a sentence ("jangan salah pilih").
4. **Edges**: more air at the end of a kept piece than at its start, and the last spoken word of
   the take always keeps its full length plus pad. Exact numbers chosen with the check.
5. **`reopenings`**: look at why img-6315 lost 11.9 s and narrow the rule (likely the 15 s window
   swallowing whole lines that only share an opening). Fix decided after the check shows it.

LLM single-word drops (row 4 of the table) are left alone unless the check shows a cheap guard.

## Constraints
- Golden rule: the check never reads media, only JSON.
- New behaviour is in the rules, with config values in `templates/default.yaml` where a number is
  involved; old jobs re-render with the new rules only when re-run.
- The replay leaves out the LLM listen-back review (`review.json`), so it scores the cut before
  that step; good enough to compare rule versions.
- Commit only this work's own files; other sessions share this checkout.

## Left to the builder
- Exact thresholds (edge pad, what "content words come back" means), set by the check numbers.
- Whether `cut-check` lives in `cli.py` or as `scripts/` helper calling the engine.
- How to tell user-accepted cuts when a job has no fixes (jobs with fixes are enough to start).
