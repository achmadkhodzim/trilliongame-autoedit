---
name: auto-caption
description: Generate styled .ass subtitle captions (word-highlight / karaoke, keyword emphasis, safe-area positioning for 9:16) from transcript.json. Use when building or changing caption styles, positions, fonts, or emphasis rules for an affiliate video job.
---

# auto-caption (stub)

Status: not implemented yet (phase 1, more styles in phase 5).

Plan:
- Input: `transcript.json` + EDL (timings remapped after trims/hook).
- Output: `captions.ass` in the job work dir, burned in during export.
- Styles are named presets (JSON) with font, size, colors, outline, position (top/middle/bottom safe area), words per line, highlight mode.
- Emphasize product names, prices, numbers and CTA words.
- Validate by rendering ONE downscaled frame only if needed; never read the video.
