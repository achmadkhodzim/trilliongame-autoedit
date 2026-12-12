---
name: analyze-video
description: Analyze a raw affiliate take locally (ffprobe metadata, silences, product visibility per sampled frame via Grounding DINO + SigLIP 2 against a reference photo or the product name), match takes to catalog products, and write compact JSON summaries. Use before choosing a hook, zoom points, or thumbnail frames, or whenever you need to know what is in the video without looking at it.
---

# analyze-video

Run from `engine/`.

## Steps

```powershell
uv run autoeditaff step probe  --job <job_id>   # probe.json: size, fps, codec, hdr, audio
uv run autoeditaff step trim   --job <job_id>   # silences.json (needs transcript.json)
uv run autoeditaff step detect --job <job_id>   # products.json
```

`detect`:
1. Prompt: template `detect.prompt`, or qwen3 (Ollama) turns the product name into English labels such as `perfume bottle. fragrance bottle.`
2. Frames at `sample_fps` (2), `analysis_width` 640 px, HDR tone-mapped, piped from ffmpeg.
3. Grounding DINO tiny (fp16) gives up to 3 boxes per frame; SigLIP 2 compares each crop with the reference photo (cosine) or with the product name (sigmoid).
4. `vis = det * sim * (0.4 size + 0.3 center + 0.3 sharpness)`. Calibrate with `sim_low`/`sim_high` and `size_full` in the template.

`products.json`: `{prompt, n_frames, visible_ratio, mean_vis, top:[{t,vis}], frames:[{t,vis,box,conf,sim,size,center,sharp}]}`. Boxes are normalized `[x0,y0,x1,y1]`. Read `top` and the summary; slice `frames` by time when needed.

## Products and matching

```powershell
uv run autoeditaff product "<shopee link>" [--name "..."] [--ref photo.jpg]
uv run autoeditaff match --job <id> --products <id> <id>   # needs the job's transcript (run probe,transcribe first)
```

- Shopee links: slug form `...-i.<shop>.<item>?image_ids=...`, product form `/product/<shop>/<item>`, short links `id.shp.ee` / `shope.ee` (resolved by redirect). The name comes from the slug (shortened by the LLM); the photo comes from `image_ids` via the public image CDN. Shopee's API is not scraped. The product form has no name or photo, so pass `--name` and `--ref`.
- Catalog: `$MEDIA_ROOT/products/<item_id>.json` plus `shopee_<item_id>.jpg`.
- `match` (template `match:`) picks a job's product from the batch's candidates: the local text model (`qwen3.5:9b`) reads the transcript, and local vision (Grounding DINO base + SigLIP 2 so400m, 0.5 fps, 75th percentile of each crop's best similarity to the product's own confirmed crops + Shopee photo) picks too. Both agree -> that product; otherwise Claude reads the transcript; Claude not sure -> `product: null` with `guesses` for the owner. Writes `match.json` and `product_seen.jpg` in the job dir. Evidence: `docs/match-study-2026-12-13.md`.
- Reference photos per product live in `$MEDIA_ROOT/products/refs/<id>/` (each link's photo + up to 8 web photos, used by `detect` for covers) and `$MEDIA_ROOT/products/crops/<id>/` (crops from takes the owner confirmed; `autoeditaff save-crops --job <id>`).

## Looking at frames

Only if numbers can't answer the question: export one downscaled JPEG (<=512 px), or a tiny `tile=6x2` contact sheet at 180 px per frame, into the scratchpad.
