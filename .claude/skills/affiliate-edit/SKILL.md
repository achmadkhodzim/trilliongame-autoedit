---
name: affiliate-edit
description: End-to-end auto-edit of an Indonesian one-take affiliate video: transcribe, trim silences, pick an optional 2-4s hook (LLM transcript score + product visibility), zoom punch-ins, captions, BGM ducking, CTA end card, 9:16 NVENC export, and 3 product-showing thumbnails. Accepts Shopee product links. Use when the user asks to edit/process an affiliate video or tune the overall pipeline. Never reorders scenes.
---

# affiliate-edit

Run from `engine/` (`uv sync` once). Ollama must be serving (`ollama serve`) with `qwen3:8b`.

```powershell
# one video, product by name, link or catalog id
uv run autoeditaff run ..\media\input\take.mov --product "<shopee link>" [--bgm music.mp3] [--template my.yaml]
# a folder of takes for several products: auto-sort by product photo, then edit each
uv run autoeditaff batch ..\media\input --products <link1> <link2> [--bgm music.mp3]
# re-run from a step after changing the template
uv run autoeditaff run --job <job_id> --from edl
uv run autoeditaff show <job_id>
```

Steps (each writes JSON to `$MEDIA_ROOT/work/<job_id>/` and can be re-run alone):
probe -> transcribe (`transcribe-id`) -> trim -> detect (`analyze-video`) -> hook -> edl -> captions (`auto-caption`) -> render + thumbnails (`ffmpeg-edit`) -> cover (tagline + HTML template).

- Trim: silencedetect cuts (> `min_silence`) plus filler words, never where whisper heard a real word.
- Hook: phrase candidates 2-4 s after `skip_start`, scored by qwen3 (Indonesian prompt, JSON schema) x `weight_text` + product visibility x `weight_product`. Chosen only if text score >= 5 and combined >= 0.4; else no hook. The moment also stays in its original place.
- Outputs: `$MEDIA_ROOT/output/<job_id>.mp4` and `<stem>_thumb{1,2,3}.jpg` (finished covers; plain frames stay in `work/<id>/frames/`). `cover.json` records title, tagline, source and `needs_review`.

Report to the user from `summary.json` only: duration in/out, removed seconds, hook text and reason, zoom count, output paths, thumbnail times and whether each is `product_confirmed`.

Tuning: everything lives in `engine/autoeditaff/templates/default.yaml` (values marked GUESS). A custom template only needs the keys it changes.
