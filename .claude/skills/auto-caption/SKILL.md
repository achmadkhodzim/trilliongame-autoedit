---
name: auto-caption
description: Generate styled .ass subtitle captions (word-highlight, keyword emphasis, safe-area positioning for 9:16, CTA end card text) from transcript.json and edl.json. Use when building or changing caption styles, positions, fonts, or emphasis rules for an affiliate video job.
---

# auto-caption

```powershell
uv run autoeditaff step captions --job <job_id>          # rewrite captions.ass from edl.json
uv run autoeditaff run --job <job_id> --from captions    # captions + re-render + thumbnails
```

How it works (`engine/autoeditaff/captions.py`):
- Words are moved onto the output timeline with `edl.out_words` (hook words appear twice, once in the hook).
- Groups of up to `max_words` / `max_chars`, broken at punctuation, pauses > 0.45 s, and at the hook/main boundary.
- One Dialogue event per word: the whole group is shown, the current word gets `highlight_color` (and a 112% pop if `pop`), emphasis words get `emphasis_color`.
- Emphasis = template `emphasis_words` + words of the product name (longer than 2 letters) + anything with a digit.
- Position: `\pos(width/2, height*y)`, `y: 0.66` by default. TikTok's bottom UI covers about the last 20% and the action buttons sit on the right, so keep `y <= 0.72` and `side_margin >= 100`.
- CTA: `cta.text` and `cta.subtext` shown during the appended end card.

Template keys (`captions:` and `cta:` in `templates/default.yaml`): font, fonts_dir, size, uppercase, max_words, max_chars, colors (#RRGGBB), outline, shadow, y, side_margin, pop, emphasis_words.

Fonts: any installed Windows font works by name. For custom fonts set `fonts_dir` (passed to the ass filter as `fontsdir`, relative to the work dir).

Checking: count events from the CLI output; to look, render and export one small frame, never open the .ass with media.
