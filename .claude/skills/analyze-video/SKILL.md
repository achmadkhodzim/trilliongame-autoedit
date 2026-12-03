---
name: analyze-video
description: Analyze a raw affiliate take locally (ffprobe metadata, silences, scene/motion stats, product visibility per sampled frame via YOLO-World/Grounding DINO + SigLIP against product name or reference photo) and write compact JSON summaries. Use before choosing a hook, zoom points, or thumbnail frames, or whenever you need to know what is in the video without looking at it.
---

# analyze-video (stub)

Status: not implemented yet (phase 1).

Plan:
- Command: `uv run autoeditaff analyze <input> --job <id> [--product "nama produk"] [--ref ref.jpg]`.
- Outputs in work dir: `probe.json`, `silences.json`, `products.json` (per-frame score, bbox, best frames), `summary.json`.
- Frames sampled at ~2 fps, downscaled; models load from `HF_HOME`.
- Read `summary.json` first; it lists top product-visible timestamps and silence totals.
