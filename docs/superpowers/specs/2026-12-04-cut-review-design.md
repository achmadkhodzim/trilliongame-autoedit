# Cut review (listen back + LLM) — design

Date: 2026-12-04. Status: approach B approved by the user.

## Why

The auto-cut still leaves mistakes a human hears at once: words clipped at a cut
("lainny" at 0:27 in IMG_6176, cut where one take runs straight into a blooper),
dangling leftovers of a botched stretch ("kalau ... yang" at 0:31; the user's CapCut
edit cut both), and cuts inside a word ("spray|nya", src 45.57→46.0). The user asked
for the cut result to be reviewed before rendering so it makes sense, with no clipped
words or wrong takes left.

## Approach B (chosen)

Listen back to the cut, then let the LLM judge what is actually heard.

1. **Audio-only preview** of the EDL (concat of kept source ranges, 16 kHz mono WAV,
   a few seconds with ffmpeg).
2. **Re-transcribe** it with the same faster-whisper settings, word timestamps; map each
   heard word back to source time through the EDL.
3. **Compare** heard words with the words we meant to keep (source transcript inside
   kept ranges). Near each cut, a kept word that is missing or heard shortened
   ("lainny", "spray") is a clipped edge.
4. **LLM review** (local Ollama, same model, unload after): the heard transcript with cut
   points marked, plus the product name. It returns issues: dangling words, wrong or
   abandoned takes, repeats, sentences that don't make sense — each pointing at heard
   word indices next to a cut.
5. **Apply once**, automatically (user's call: auto-apply, everything logged): clipped
   edges → move that cut edge to the nearest quiet gap between words; LLM issues →
   extra drops on whole words near a cut. Re-plan trim/EDL with them, then render.
6. **Log** to `review.json` (issues, what was applied, seconds removed/added, before/after
   heard text) and show it on the dashboard job page ("Edit review: removed 'kalau yang'
   — dangling words").

Rejected: A (LLM on text only) can't hear clipped endings, which is half the problem.

## Also: cut edges must land in gaps between words

Every cut edge (silences, drops, restarts) snaps to the nearest low-energy point
between words within a small window, and never lands inside a word unless audio is
quiet there. Fixes "spray|nya" and the "lainnya" edge even before the review runs.

## Guardrails

- LLM drops only words within 2 words of an existing cut; never inside the hook; at
  most ~6 s removed per video in total; each issue must name words that were heard.
- One review pass, no loops. If whisper/LLM fails, skip the review (log it), render
  as before; never fail the job.
- New step `review` between `edl` and `captions`, re-runnable alone, writes
  `review.json`; `review.enabled` in the template (default on).

## Success on IMG_6176

"lainnya" heard whole at ~0:27; no "kalau yang" leftover around 0:31; "spraynya"
not split; word agreement with the CapCut reference stays ≥ 0.923; other jobs'
kept duration changes stay small and explained.
