---
name: ffmpeg-edit
description: Render an edit decision list (edl.json) to a 9:16 video with FFmpeg h264_nvenc, including trims, hook prepend with flash, zoom punch-ins, .ass caption burn-in, BGM with sidechain ducking, and a CTA end card; also extracts thumbnail frames. Use for any FFmpeg command building, export settings, or render debugging.
---

# ffmpeg-edit

```powershell
uv run autoeditaff step edl --job <job_id>
uv run autoeditaff step render --job <job_id>
uv run autoeditaff step thumbnails --job <job_id>
```

## edl.json (single source of truth)

```json
{"source": "...", "source_info": {"width":1080,"height":1920,"fps":30,"hdr":false,...},
 "output": {"width":1080,"height":1920,"fps":30}, "base_crop": {"x","y","w","h"},
 "segments": [{"role":"hook|main","src":[s,e],"out":[s,e],"zoom":1.12,"crop":{"x","y","w","h"}}],
 "flash": 0.12, "main_end": 70.0, "cta": {"enabled":true,"start":70.0,"duration":2.5},
 "bgm": null, "captions": "captions.ass", "duration": 72.5}
```

- Main segments are always in source order. Only the hook (a copy of a later moment) comes first.
- Crops are in source pixels. Landscape sources get a 9:16 crop centered on the product's median x.
- Zoom: every `zoom.every`-th segment >= `min_segment` s gets `zoom.amount`, centered on the product box if visible, else slightly above center (face). Pieces longer than `split_long` are split at the nearest word gap so long talking stretches still get punch-ins.

## Render (`render.py`)

- One input per segment with `-ss/-t` before `-i` (accurate seek, bounded memory), each: crop, lanczos scale, setsar, fps, trim; audio: 10/15 ms fades to kill clicks. Then `concat`.
- After concat: `tpad` clones the last frame for the CTA, `drawbox` dims it, `ass` burns captions (run with `cwd` = work dir so the filter path is relative and needs no `C\:` escaping).
- Audio: `apad` to full length, `loudnorm` (-14 LUFS), optional BGM: `-stream_loop -1`, volume, fade-out, `sidechaincompress` keyed by the voice, `amix`, `alimiter`.
- HDR sources (HLG/PQ) get a zscale + tonemap(hable) prefix.
- The graph goes to `filter_graph.txt` and is passed with `-/filter_complex` (FFmpeg 7+); the args are saved to `ffmpeg_args.txt` for debugging.
- Encode: `h264_nvenc -preset p6 -tune hq -rc vbr -cq 21 -maxrate 10M`, AAC 192k, `+faststart`.

Debugging: `run_ffmpeg` raises with only the last 15 stderr lines. Run with `-v error`; never paste full logs.

## Thumbnails

Top `count` frames by product visibility, at least `min_gap` s apart, cropped 9:16 and pushed in so the product box is about 55% of the width (max 1.35x). Fallback frames are flagged `product_confirmed: false`. Optional `thumbnails.title` text via drawtext.
