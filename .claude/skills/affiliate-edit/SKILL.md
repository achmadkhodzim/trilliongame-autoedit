---
name: affiliate-edit
description: End-to-end auto-edit of an Indonesian one-take affiliate video: transcribe, trim silences, pick an optional 2-4s hook (LLM transcript score + product visibility), zoom punch-ins, captions, BGM ducking, CTA end card, 9:16 NVENC export, and 3 product-showing thumbnails. Use when the user asks to edit/process an affiliate video or tune the overall pipeline. Never reorders scenes.
---

# affiliate-edit (stub)

Status: not implemented yet (phase 1). Orchestrates the other skills.

Plan:
1. `transcribe-id` -> transcript.json
2. `analyze-video` -> silences.json, products.json
3. Build EDL: keep order, cut silences/fillers, optional hook copied to start (score = LLM via Ollama `LLM_MODEL` + product visibility), zoom points.
4. `auto-caption` -> captions.ass
5. `ffmpeg-edit` -> final mp4 + 3 thumbnails (each must contain the product; reject frames below the visibility threshold).
6. Report only `summary.json` to the user: durations before/after, hook range and reason, output paths.
