# Cover thumbnails from HTML templates — design

Date: 2026-12-04. Status: approved by the user 2026-12-04.

## Intent and why

Each edited affiliate video needs a cover (the thumbnail shown in the TikTok/Shopee feed)
in the user's house style. Reference: `media/reference/heuraher-Cover.jpg` (made by hand
for the CapCut edit of IMG_6176). Today the engine exports 3 plain frames
(`render.thumbnails`, FFmpeg crop + optional `drawtext` title), so the user still has to
design every cover by hand.

The cover is drawn from an **HTML/CSS template rendered to PNG/JPG** because the project
will lean on HTML-to-video for motion graphics later (HyperFrames skills are already
vendored in `.claude/skills/`). One template language for covers and motion graphics,
and HTML is cheap for agents to read and edit.

## The reference look (template `cover-frame`, v1)

From the reference at 1080x1920:

- **Background:** the same frame, scaled to cover the canvas and heavily blurred.
- **Inset:** the sharp frame, about 85% of the canvas, centered, rounded corners, thin
  red border. Fixed red (sample it from the reference: deep crimson, ~#B3122E); it does
  NOT follow the product color.
- **Title:** brand + product, white, very bold uppercase sans, stacked on up to 2 lines,
  centered in the upper part of the inset (e.g. "HEURA" / "HER").
- **Tagline:** white text, lowercase/sentence case as spoken, on a solid red box (same
  red) right under the title, box width fits the text.
- Positions/sizes are measured from the reference image by the builder.

## Goals

1. A `cover` pipeline step that writes the cover image(s) to the job work dir and
   `$MEDIA_ROOT/output/`, re-runnable on its own (`run --job <id> --from cover`).
2. **Photo:** the clearest product frame, chosen exactly as today
   (`pick_thumbnail_times`, highest visibility, product box punch-in). The tagline does
   NOT influence which frame is used.
3. **Title:** brand + product name, **stored on the catalog product** as a new
   `cover_title` field (backend `products.py` + engine `catalog.py`). First time it is
   empty, it is filled automatically from the Shopee short name (`shopee.short_name`),
   shortened for the cover. Editing the title (from the job page or the Products page)
   updates the product, so every video of that product, past and future, uses it.
   Jobs read the title from the product at cover-render time; they don't keep their own
   copy. After a title edit, the dashboard offers "re-render covers for all jobs of
   this product".
4. **Tagline:** taken from what is actually said in the video: whatever the script is
   highlighting (a promo, a feature, a benefit, how to use it, etc.). The local LLM
   (Ollama `qwen3:8b`, `llm.chat_json`) reads the edited transcript and returns one short
   line (about 3-7 words) close to the speaker's own words, plus the source segment
   timestamps for traceability. Written to `cover.json` with `source: "transcript"`.
   **Fallback** when no line passes the "actually said" check (or the video has nothing
   quotable): the LLM generates a tagline from the product itself (name, category,
   what it is for), stored with `source: "generated"`. The cover still renders with a
   tagline; the dashboard shows a small "generated" marker so the user knows to glance
   at it. If the LLM is unreachable, the cover renders title-only and the job is
   flagged for review (the step does not fail the job).
   The tagline generator sits behind one small function/provider setting so a cloud
   model (e.g. a GPT API) can be plugged in later; only Ollama is implemented now.
5. Template = a folder holding an HTML file (+ CSS, font files); the engine injects the
   photo path, title and tagline as data and screenshots at exactly 1080x1920.
6. Dashboard: the job page shows title and tagline, both editable; saving re-renders
   only the cover (seconds), not the video.
7. Built so more cover templates can be added later by dropping in a new folder; the
   edit template YAML picks which cover template to use.

## Non-goals

- Multiple cover styles now. Only `cover-frame` ships; the format must allow more.
- Motion graphics / HyperFrames integration. Templates are kept self-contained so they
  can move to HyperFrames later, but no HyperFrames code now.
- Changing how the cover photo is chosen.
- Implementing a GPT/cloud provider now (only the seam for it).
- Product-derived colors.

## Anti-goals (fails even if it "works")

- A transcript tagline that the speaker never said, or any tagline (including the
  generated fallback) that invents a price, discount or promo not in the transcript.
- Text that overflows the box, gets cut off, or wraps badly on long product names.
- Cover rendering that needs the network (fonts from Google Fonts, CDN scripts):
  everything is local.
- Reading raw media into Claude's context (project golden rule).

## Constraints

- Windows 11 native, Python 3.12 / uv in `engine/`; GPU VRAM is shared, so the LLM call
  must unload (`keep_alive: 0`) like the other steps.
- Paths via `MEDIA_ROOT`; every step writes JSON in the job work dir.
- Indonesian captions/taglines; code and docs in English.
- Playwright + Chromium is a new dependency; the browser binary must not be installed
  into the repo.

## Approaches considered

- **A. Pillow in Python:** fast, no new dependency, templates as YAML layout numbers;
  new designs mean tweaking numbers and code.
- **B. HTML/CSS template captured with headless Chromium (chosen by the user):**
  templates are HTML/CSS, easiest to design and for agents to edit, the dashboard
  preview is the page itself, and it matches the planned HTML-to-video motion graphics.
  Costs Playwright/Chromium (~150 MB) and a slower cold start.
- **C. FFmpeg filters:** rounded corners and auto-sized text boxes are fragile; rejected.

Renderer call (Claude's): Playwright for Python, not HyperFrames `snapshot`, since
snapshot is an inspection tool, not a final-output renderer.

## Decided by the user

- Cover design is identical for every video; only title and tagline change.
- Frame color and shape match the reference, not the product.
- Tagline comes from the spoken content, whatever the video is highlighting.
- Cover photo = clearest product frame, not the moment the tagline is spoken.
- Use HTML templates (approach B); more templates will come later.
- Title edits are saved to the product, so all videos of that product share them.
- No quotable line → the LLM generates a tagline from the product; a cloud model
  (e.g. GPT API) may replace or join Ollama for this later.

## Claude's calls (correct me)

- The cover template is applied to all 3 thumbnail frames (same title/tagline), so the
  dashboard's existing "choose thumbnail" picker still works; plain frames are no
  longer exported.
- Title auto-shortening: LLM or rule trims to brand + product line, max ~2 lines at the
  template's font size; user edits fix the rest.
- The template folder ships one open-licence heavy sans font (e.g. Montserrat
  ExtraBold/Black, OFL) as a local file, closest match to the reference.
- User tagline edits are stored in `cover.json` with `edited: true` so a later re-run
  of the `cover` step keeps them instead of asking the LLM again. A "reset / generate
  ulang" button next to the tagline clears the edit and asks the LLM again.
- The generated fallback never mentions price, discount or promo (those only come
  from the transcript), and it is marked "generated" in the dashboard.
- If Ollama is down, the cover renders title-only and the job is flagged for review
  rather than failing; the video itself is unaffected.
- `cover` is a new step after `thumbnails` (it reuses the chosen frames), so
  `--from cover` re-renders just the covers.

## Left to the builder

- Exact pixel layout measured from the reference; HTML/CSS structure; how data is
  injected (query string, inline JSON, or a templated file).
- Text fitting strategy (shrink-to-fit vs. max lines) as long as nothing overflows.
- Prompt wording and JSON schema for the tagline LLM call; guardrail that the tagline's
  content words appear in the transcript.
- Where the Chromium binary lives (e.g. under `C:\AIModels` or Playwright's default
  user cache) and how the engine finds it.
- Backend endpoint shape for editing title/tagline and re-rendering the cover.
- Tests: tagline guardrail, template data injection, a smoke render of one cover.
