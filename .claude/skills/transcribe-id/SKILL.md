---
name: transcribe-id
description: Transcribe Indonesian (Bahasa Indonesia) speech from a video or audio file with local faster-whisper, producing word-level timestamps as transcript.json in the job work dir. Use when a job needs a transcript, word timings, filler/silence detection input, or caption text. Never read the media itself; run the script and read the JSON summary.
---

# transcribe-id (stub)

Status: not implemented yet (phase 1).

Plan:
- Command: `uv run autoeditaff transcribe <input> --job <id>` (in `engine/`).
- Model from `WHISPER_MODEL` (default large-v3), `float16` on CUDA, `language=id`, `word_timestamps=True`, VAD filter on.
- Output: `$MEDIA_ROOT/work/<id>/transcript.json` with `segments[{start,end,text,words[{w,start,end,p}]}]` and a `summary` block (duration, word count, avg confidence).
- Read only `summary` and the slices you need; never print the whole transcript into context.
