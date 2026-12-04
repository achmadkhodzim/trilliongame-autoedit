# Timeline editor: fix small cut errors by hand

## Why
The automatic cut is mostly right, but small errors keep slipping through: a fraction of a
second of the speaker reaching for the glass, a word clipped too early, a stray scene after
the closing line. Today the only way to fix them is a Redo note, which an LLM has to
interpret, followed by a 1-2 minute render to find out whether it worked. For a few frames
that is slow and unreliable. The user wants to fix these themselves, the way they would in
a web editing app: see the cut, change it, watch the result immediately.

Success: a small error is fixed in under a minute, and the rendered video matches what the
timeline preview showed.

## Goals
- A second way to redo a job, in the Redo tab: "Fix on the timeline" next to "Describe what's
  wrong" (the note). It opens the timeline editor showing the whole original take: kept parts
  and cut parts. Decided with the user: the timeline is a redo option for the few jobs with
  errors, not a step every job goes through.
- Edit by words (select words, cut or put them back) and by edges (drag a clip edge to
  fine-tune to the frame). Decided with the user: both ("C").
- Instant preview of the edit in the browser, including parts that are put back, with no
  render per tweak.
- Save renders exactly what the preview showed, in the background.
- Edits survive later re-runs of the job (re-judged retakes, bulk re-render).

## Non-goals
- No change to the automatic edit. Jobs that came out right are never touched; nothing is
  made for a job (not even the preview copy) until the user opens its timeline.
- No reordering, no splitting into new scenes, no multi-track, no transitions. One take, in
  filmed order (project rule: never reorder scenes).
- No editing of captions styling, zooms, music, cover or hook position in this tab.
- Added later (user's request): caption word text can be fixed here too. Double-click a kept
  word (or Enter, or "Fix text"), type the right text (1-40 characters); "Fix all N" applies it
  to the other kept places that read the same. Stored as `caption` items with
  `"by": "timeline"`, one per word; a words-only save re-renders from `captions`. "Reset to
  automatic cut" leaves caption fixes alone.
- Not a phone editor. Desktop browser first; on a tablet it should still work with touch
  drag, on a phone it may be view-only.

## Anti-goals
- The preview and the final render disagreeing (an edit that "looked fixed" but renders
  differently). This would make the tool worse than a Redo note.
- The engine silently undoing the user's hand edits on a later run.
- Making every edit wait on a render.

## Approaches considered
1. **Preview copy played in the browser (picked by the user).** Each original take gets a
   one-time low-res H.264 copy (NVENC, a few seconds). The browser plays it and jumps over
   cut parts, so edits show instantly. Cost: extra disk per take; a small hitch at each cut
   in the preview only. Captions/zoom/music are not in the preview.
2. Edit the finished video only. Rejected: parts the engine cut are not in it, so nothing
   can be put back, which is half of the errors.
3. Quick server render after each change. Rejected: exact, but 10-30 s per tweak is the
   slowness this tool exists to remove.

## What the user sees (Redo tab > Fix on the timeline)

```
 ┌──────────────── video (preview copy, 9:16) ───────────────┐   ▶ 0:16.4 / 0:34.2
 │                                                           │   [Undo] [Redo]
 │                   current word: "minumnya"                │   [Save & render] [Discard]
 └───────────────────────────────────────────────────────────┘
 zoom ─○──────
 time   0:10        0:12        0:14        0:16        0:18      (finished-video time)
 clips  ███████████░░░░░░░░░░░███████████████████░░░░████████     █ kept   ░ cut
 level  ▁▃▆▇▅▃▁▁▁▁▂▇▂▁▁▁▁▃▆▇▆▅▄▅▆▇▆▅▃▂▁▃▅▆▇▅▃▁▁▁▂▃▆▇▆▅▃▂▁▁▁   (loudness, shows pauses/clinks)
 words  tubuh.  ~cara~ ~minumnya~  Cara minumnya juga gampang, tinggal ...
```

- One row per lane, all aligned on the source take's time axis: clip track (kept solid, cut
  faded), loudness strip, words (cut words greyed and struck through), playhead.
- Zoomable and scrollable horizontally. The axis labels show finished-video time for kept
  parts (what the user sees in the rendered video and in Redo notes).
- Hook (if any): shown as a separate block before the track, with a "Remove hook" action
  only. It is not editable here.

### Editing
- **Words:** click a word to select; shift-click or drag across words for a range. Actions:
  Cut (Delete key) for kept words, Put back for cut words. The cut snaps to the gaps
  between words, using the same audio-level edges the engine uses.
- **Edges:** drag the start or end of a kept clip. Snaps to word edges and pause edges by
  default; hold Alt for free movement, which is still rounded to whole frames of the source.
  Dragging an edge into a cut part puts that part back; dragging into a kept part cuts it.
- **Playback:** Space plays/pauses the edit (skipping cut parts). Clicking on the timeline
  moves the playhead. Playing over a cut part when the playhead is inside it (e.g. after
  clicking there) plays the cut footage so the user can judge it, with the track marking
  that it is cut.
- Undo/redo for all edits in the session (Ctrl+Z / Ctrl+Shift+Z).
- A list "Your changes" under the timeline, one line per change ("Cut 0:12.3-0:13.1 'cara
  minumnya'"), each removable.

### Saving
- Save & render: stores the edits and renders the job in the background (job goes to
  queued/running like any rerun; the "ready" mark is cleared as today).
- Discard: drops unsaved edits.
- Leaving the timeline (closing it, switching tabs, leaving the page) with unsaved edits
  asks first.

## How it works

### Preview copy
- File: `$MEDIA_ROOT/work/<job>/preview.mp4`, made from the original take with h264_nvenc:
  short side 360-540 px, audio AAC, keyframe interval about 0.5 s so seeking is fast.
- Picture: the same static 9:16 crop as the render's base crop (no zooms), so the user
  judges what the viewer will see. Constant frame rate at the probed fps (VFR phone footage
  is forced to CFR) so preview time = source time and "whole frames" is well defined.
  Rotation is applied as ffmpeg does by default. (Our call.)
- Made on first open of the job's timeline (a small background task with progress shown,
  outside the job queue so it never blocks renders), and remade if the source file changes.
  Not made in the main pipeline. If the original take is missing, the tab says "Original
  take not found" and stays view-only. The copy is kept until the job is deleted.
  (Our call.)
- Served by a new `GET /api/jobs/{id}/preview` endpoint with HTTP range support (needed for
  seeking), same path checks as `/video`.

### Data the tab loads
- `GET /api/jobs/{id}/timeline-data` returning, in one JSON: duration, fps, the source
  words with times and kept/cut state (words as the captions show them: with Claude's
  wording corrections and caption fixes; restored parts get captions in the render), the current kept ranges (from the EDL, hook
  excluded), hook info, audio levels (the 50 ms dB levels the engine already computes;
  may be downsampled), and the job's existing hand edits.
- All times are source-take seconds. Finished-video times are computed in the browser from
  the kept ranges.

### Storing edits
- Edits are saved as `fixes.json` items of the existing kinds `cut` and `restore`, with
  `src` ranges in source seconds, plus `"by": "timeline"` (Redo note fixes have no `by` or
  `"by": "note"`). They show in the Redo tab's "Your fixes" list like any fix and can be
  removed there too.
- What the tab shows is the current EDL (engine cut + note fixes + cut review + earlier
  timeline items). On save, the timeline's kept-range list is diffed against that current
  kept list; only the differences become new timeline items. No baseline file is needed.
- Timeline items are kept as two disjoint sets of ranges (hard cuts, hard restores). A new
  item wins over older timeline items it overlaps: a new restore removes the overlapping
  part of older timeline cuts and the other way round. Adjacent ranges of one kind merge.
  So repeated saves never pile up contradicting items.
- Note fixes are not touched. Where a timeline item and a note fix disagree, the timeline
  wins (it is applied last). Removing a note fix in Redo leaves timeline items as they are.
- "Reset to automatic cut" in the tab removes all timeline items (and re-renders).
  (Our call.)

### Rendering exactly what was previewed
- One choke point: every EDL is built by `pipeline._build_edl`. It applies the timeline
  items to the trim plan's `keep` list as the last thing (subtract hard cuts, union hard
  restores) before `build_edl`. So trim, edl and the cut review's re-plan all end with the
  user's hand edits, whatever ran before. The cut review must also not report or count
  changes inside timeline ranges. (Our call.)
- On save, the backend writes the timeline items and re-runs from `edl` with the cut
  review skipped for this run, then `captions` onward. Skipping the review means no LLM
  call and no other parts cut behind the user's back. Detect/hook do not depend on the
  timeline and are kept. (Our call.)
- "Exactly" means the same kept source ranges in the same order. `build_edl`'s own work on
  those ranges (splitting long pieces for zooms, audio fades, the hook flash, end card) is
  allowed: it does not change which footage is in. (Our call.)
- Items are source-time ranges of the footage, which never changes, so they survive
  re-transcription and re-judged retakes; the words lane is simply recomputed.
- Save while the job is queued or running: the button is disabled with "Wait for the
  current run to finish"; the API answers 409. (Our call.)

### Preview playback in the browser
- One `<video>` element on the preview copy. While playing, when the playhead reaches the
  start of a cut part, seek to the end of it (requestVideoFrameCallback or a fine timer, not
  `timeupdate`, which is too coarse). A small hitch at each jump is acceptable.
- The final render does not have this hitch.

## Constraints
- Never reorder scenes; the timeline can only keep or cut parts of one take, in order.
- Paths always through `MEDIA_ROOT`; preview copy lives in the job work dir.
- UI copy in English.
- The source `.MOV` files are not served to the browser; only the preview copy.
- Works over the LAN address as well as localhost.
- Backend restarts re-queue running jobs; the preview task must be safe to re-run.
- Every new engine step writes JSON / files to the job dir and is re-runnable on its own.

## Left to the builder
- Exact preview resolution and bitrate, and whether the copy is made in the pipeline or
  only on first open.
- Timeline rendering technique (DOM vs canvas), zoom levels, colours, keyboard map beyond
  the keys above.
- How the loudness strip is downsampled.
- Whether the preview hitch at cuts is reduced with a second, preloaded video element.
