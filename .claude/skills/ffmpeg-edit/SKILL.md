---
name: ffmpeg-edit
description: Render an edit decision list (edl.json) to a 9:16 video with FFmpeg h264_nvenc, including trims, hook prepend, zoom punch-ins, .ass caption burn-in, BGM with sidechain ducking, and a CTA end card; also extracts thumbnail frames. Use for any FFmpeg command building, export settings, or render debugging.
---

# ffmpeg-edit (stub)

Status: not implemented yet (phase 1).

Plan:
- Command: `uv run autoeditaff render --job <id>`.
- Build filter graphs in Python from `edl.json`; never hand-edit long ffmpeg strings.
- Always run with `-hide_banner -v error -stats`; surface only the last lines on failure.
- Export: 1080x1920, h264_nvenc, CQ-based quality preset, AAC 192k, loudness-normalized.
- Write `render.json` (output path, duration, size, encoder) for the caller to read.
