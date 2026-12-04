# Redo note: describe what is wrong, confirm the fixes, re-render

## Why
After watching a finished edit the user knows what is wrong ("0:12 masih ada 'jadi gini'",
"kata 'serumnya' kepotong", "hook-nya gak usah"). The Redo tab could only re-render with a
style or redo everything, so there was no way to tell the edit what to change.

## What the user does
1. Redo tab: types a note, clicks "Find fixes".
2. The LLM turns the note into a checklist of concrete fixes, all ticked:
   - Cut "jadi gini" (0:12-0:14)
   - Put back "serumnya" (after 0:31)
   - Caption "serum" -> "serumnya" (0:20)
   - Remove the hook "..."
   Requests a note cannot drive (zoom, music, cover, speed...) are listed as "Can't do from a
   note yet" instead of being guessed.
3. The user unticks what is wrong and clicks "Apply N fixes & re-render", or discards.
4. Applied fixes stay with the job ("Your fixes" list) and each can be removed (re-renders).

Decided with the user: show the fixes first and let them confirm (not auto-apply).

## Approaches considered
- **Note to fixes via LLM, user confirms (picked).** Works for any wording; the checklist
  catches misreadings before a render.
- Note as extra context for the existing cut review. Rejected: that review may only drop
  words within 2 words of a cut, so it can't act on most notes.
- Save the note only. Rejected: changes nothing in the video.

## How
- Engine `notefix.py` (pure): timeline of source words with state (in video / cut) and
  output times, the prompt, vetting of the LLM's fixes (valid word numbers, cut only words
  in the video, restore only cut words, caption one word per word, hook off only with a
  hook), labels with output times.
- CLI `note-fixes --job ID --note TEXT` writes `note_fixes.json` (the proposal).
- `fixes.json` in the job dir holds applied fixes (source-time ranges), used on every run:
  trim adds cuts to its drops and restores as keeps; the cut review keeps them too and
  never re-drops a restored part; hook skips cut parts and is off when asked; captions use
  the corrected words.
- Applying re-runs from `trim`; product detection does not depend on the cut and is kept.
- Backend: GET fixes, POST propose / apply, DELETE one fix / the proposal.

## Not in scope
Zoom, music, speed, cover and caption style changes from a note; choosing a different hook.
