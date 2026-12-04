# Cover Thumbnails Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every job gets 3 cover thumbnails in the reference style (blurred background, red-bordered inset, product title, spoken tagline), rendered from an HTML template, with title/tagline editable in the dashboard.

**Architecture:** `thumbnails` keeps choosing the clearest product frames but writes them as plain frames into the job dir. A new `cover` step (after `thumbnails`) picks a tagline (new `tagline.py`), resolves the title from the catalog product's `cover_title`, and renders each frame through an HTML template with Playwright (new `cover.py`, templates under `engine/autoeditaff/covers/<name>/`). Backend adds title/tagline edit endpoints that re-run only `cover`; the web job page and Products page get the editors.

**Tech Stack:** Python 3.12 + uv, Playwright for Python (Chromium), Ollama `qwen3:8b` via `llm.chat_json`, FastAPI, React + Vite.

**Spec:** `docs/superpowers/specs/2026-12-04-cover-thumbnail-design.md`

## Global Constraints

- Cover output is exactly 1080x1920 JPEG, one per chosen thumbnail frame (`thumbnails.count`, default 3).
- Frame color/shape fixed to the reference (`media/reference/heuraher-Cover.jpg`), red ~#B3122E; never derived from the product.
- Cover photo = the frames `pick_thumbnail_times` already chooses; the tagline never changes frame choice.
- Tagline 3-7 words, Indonesian, from spoken words (`source: "transcript"`); fallback `source: "generated"` from the product; never a price/discount/promo that is not in the transcript.
- Title lives on the catalog product (`$MEDIA_ROOT/products/<id>.json`, key `cover_title`), shared by every job of that product.
- Ollama down → title-only cover, `needs_review: true`; the step must not fail the job.
- User tagline edits (`edited: true` in `cover.json`) survive any re-run, including forced ones; only the reset action clears them.
- No network at render time: fonts and template assets are local files. Chromium is installed outside the repo (`PLAYWRIGHT_BROWSERS_PATH=C:\AIModels\playwright`).
- Never Read video/image files into context; check output by script (size, pixel stats) and at most one ≤512px JPEG.
- Ruff clean, type hints, pure functions taking paths and returning JSON-serializable dicts.

## Review Focus

1. Long product name (e.g. "HEURA Way Back Home Extrait de Parfum") or long tagline → text shrinks/wraps inside the inset, never overflows or clips (Task 3 test).
2. Tagline/title containing quotes, `&`, `<`, apostrophes or emoji → rendered literally, no broken HTML or script injection (Task 3 test).
3. Older jobs whose `job.json` has no `product_id`, or a product not in the catalog → title found by name, else the job's product name; no crash (Task 1 test).
4. Ollama unreachable during `cover` → title-only cover, `needs_review`, step succeeds (Task 4 test).
5. User edits the tagline, then re-runs the job `--from edl` → the edited tagline is kept (Task 4 test).

---

### Task 1: Catalog title + product id on jobs

**Files:**
- Modify: `engine/autoeditaff/catalog.py` (add functions)
- Modify: `engine/autoeditaff/pipeline.py:21-37` (`create_job` gains `product_id`)
- Modify: `engine/autoeditaff/cli.py:134,155-159` (pass catalog id when the product came from the catalog)
- Test: `engine/tests/test_cover.py` (new)

**Interfaces:**
- Produces: `catalog.find(product_id: str | None, name: str) -> dict | None` (by id, else first entry whose `name` equals `name`); `catalog.cover_title(entry: dict | None, fallback_name: str) -> str` (returns `entry["cover_title"]` if set, else `entry["name"]`, else `fallback_name`; when `entry` lacks `cover_title` it writes `cover_title = entry["name"]` back to the catalog file); `catalog.save(entry: dict) -> None`.
- Produces: `pipeline.create_job(..., product_id: str | None = None)` writes `"product_id"` into `job.json`.

- [ ] **Step 1: Write failing tests** in `engine/tests/test_cover.py` using `monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))` (clear any `get_settings` cache if it has one):
  - `test_find_by_id_then_name`: catalog has `{"id":"41632673240","name":"HEURA Way Back Home"}`; `find("41632673240","x")["id"] == "41632673240"`; `find(None,"HEURA Way Back Home")["id"] == "41632673240"`; `find(None,"nope") is None`.
  - `test_cover_title_initialised_and_kept`: entry without `cover_title` → returns `"HEURA Way Back Home"` and the file now has `cover_title`; after setting `cover_title="HEURA HER"` in the file, `cover_title(find(...), "x") == "HEURA HER"`.
  - `test_cover_title_no_catalog_entry`: `cover_title(None, "Parfum Lokal") == "Parfum Lokal"`.
- [ ] **Step 2:** Run `uv run pytest tests/test_cover.py -q` → FAIL (`find` not defined).
- [ ] **Step 3:** Implement the three catalog functions and the `product_id` parameter (the initial `cover_title` is the catalog `name`, which `shopee.short_name` already trimmed to brand + product line; no extra LLM call — the user fixes the rest on the Products page); in `cli.py` pass `p["id"]` wherever the product came from `catalog.get` (single run and batch/match path), else `None`.
- [ ] **Step 4:** `uv run pytest -q` → all pass; `uv run ruff check autoeditaff tests` → clean.
- [ ] **Step 5:** Commit `engine: product id on jobs, catalog cover_title`.

### Task 2: Tagline picker

**Files:**
- Create: `engine/autoeditaff/tagline.py`
- Test: `engine/tests/test_cover.py`

**Interfaces:**
- Consumes: `llm.chat_json(cfg, system, user, schema, unload=True)`, `llm.LLMError`.
- Produces:
  - `spoken_text(transcript: dict, edl: dict) -> str` — words of `transcript["segments"][*]["words"]` (`w`, `s`, `e`) whose midpoint lies inside any EDL segment `src` range with `role == "main"`, joined in source order.
  - `is_spoken(tagline: str, spoken: str, min_share: float = 0.8) -> bool` — lowercase, strip punctuation; content words (len ≥ 3) of the tagline, at least `min_share` of them must appear in `spoken`'s word set. Empty tagline → False.
  - `mentions_offer(text: str) -> bool` — True if it matches `rp|ribu|rb|diskon|promo|gratis|harga|murah|voucher|cashback|flash ?sale|potongan|\d+ ?%`.
  - `pick_tagline(transcript: dict, edl: dict, product: str, cfg: dict, llm_cfg: dict) -> dict` returning `{"text": str | None, "source": "transcript" | "generated" | "none", "start": float | None, "end": float | None, "needs_review": bool}`.

Behaviour of `pick_tagline`: (1) ask the provider for one 3-7-word tagline taken from `spoken_text`, plus source `start`/`end`; accept if `is_spoken`. (2) else ask for a generated tagline from the product name only; accept if not `mentions_offer` and 2-7 words. (3) else `source: "none"`, `needs_review: True`. Any `LLMError` anywhere → `{"text": None, "source": "none", ..., "needs_review": True}`. `source: "generated"` also sets `needs_review: True`. Provider is chosen by `cfg["provider"]`; only `"ollama"` exists (call `chat_json`); any other value raises `ValueError("cover provider <x> not implemented")`. Prompts are Indonesian, in the style of `hook._llm_scores`; ask for wording close to the speaker's own words, emphasising what the video highlights (promo, feature, benefit, usage).

- [ ] **Step 1: Write failing tests** (monkeypatch `tagline.chat_json`):
  - `test_spoken_text_uses_main_segments_only`: words at 1.0 (in main `src [0,2]`), 5.0 (in hook only `src [4,6]`), 9.0 (outside) → result is just the first word.
  - `test_is_spoken`: `is_spoken("jangan kehabisan promonya", "promonya jangan sampai kehabisan ya")` True; `is_spoken("wangi tahan 12 jam", "wanginya enak banget")` False; `is_spoken("", "x")` False.
  - `test_mentions_offer`: True for `"diskon 50%"`, `"cuma Rp99 ribu"`; False for `"wangi mewah seharian"`.
  - `test_pick_transcript_ok`: fake LLM returns a spoken line → `source == "transcript"`, `needs_review is False`.
  - `test_pick_falls_back_to_generated`: first call returns an unspoken line, second returns `"wangi mewah seharian"` → `source == "generated"`, `needs_review is True`.
  - `test_generated_with_offer_rejected`: second call returns `"diskon gede hari ini"` → `source == "none"`.
  - `test_llm_down`: fake raises `LLMError` → `text is None`, `source == "none"`, `needs_review is True`.
- [ ] **Step 2:** Run → FAIL (module missing).
- [ ] **Step 3:** Implement `tagline.py` as specified.
- [ ] **Step 4:** `uv run pytest -q` and ruff → pass.
- [ ] **Step 5:** Commit `engine: tagline picker with spoken-words guardrail and product fallback`.

### Task 3: HTML cover template + Playwright renderer

**Files:**
- Modify: `engine/pyproject.toml` (`uv add playwright`)
- Modify: `.env.example` (or README env section) — `PLAYWRIGHT_BROWSERS_PATH=C:\AIModels\playwright`
- Create: `engine/autoeditaff/covers/cover-frame/index.html`, `style.css`, `Montserrat-Black.ttf`, `OFL.txt`
- Create: `engine/autoeditaff/cover.py`
- Test: `engine/tests/test_cover.py`

**Interfaces:**
- Produces: `cover.template_dir(name: str) -> Path` (raises `KeyError` if no `covers/<name>/index.html`); `cover.render_covers(frames: list[Path], title: str, tagline: str | None, template: str, out_paths: list[Path], quality: int = 92) -> list[Path]` — one browser for all frames, viewport 1080x1920, deviceScaleFactor 1, JPEG output.
- Template contract (for future templates): `index.html` defines `window.renderCover({photo, title, tagline})` which fills the page using `textContent` only (never `innerHTML`), resolves a Promise once the image and `document.fonts` are loaded and text fitting is done. `photo` is a `file:///` URL. `tagline: null` hides the tagline box.

Setup steps the implementer runs: `uv add playwright`; `$env:PLAYWRIGHT_BROWSERS_PATH='C:\AIModels\playwright'; uv run playwright install chromium`. Font: Montserrat Black (OFL) from the official repo `github.com/JulietaUla/Montserrat` — **ask the user before downloading** (state file, source, size); if declined, use the installed `Arial Black` via `local()` and note it.

Layout (measure from the reference with a script, not by viewing it): full-bleed photo with `filter: blur(~40px)` scaled ~1.15; inset ≈ 85% width centered, `border-radius` ≈ 28px, border ≈ 6px #B3122E; title white, uppercase, Montserrat Black, centered, max 2 lines at top of the inset, with a soft text shadow for legibility; tagline white bold on a #B3122E box sized to the text, directly under the title. Text fitting: shrink font-size stepwise until title ≤ 2 lines and tagline ≤ 2 lines and both fit the inset width.

- [ ] **Step 1: Write failing tests** (mark with `pytest.mark.skipif` when Chromium is not installed, detected via `playwright` executable path check):
  - `test_render_cover_size`: Pillow makes a 1080x1920 gray JPEG in `tmp_path`; `render_covers([img], "HEURA HER", "jangan kehabisan promonya", "cover-frame", [out])` → `out` exists, `Image.open(out).size == (1080, 1920)`; a pixel on the inset border column is red-dominant (R > 120, G < 80, B < 90).
  - `test_render_long_text_fits`: title `"HEURA Way Back Home Extrait de Parfum"`, tagline `"wanginya tahan lama banget seharian penuh"` → render succeeds and the template reports no overflow (have `renderCover` resolve `{overflow: bool}`; assert `False`).
  - `test_render_escapes_text`: title `'<b>A&B</b> "Q"'` → no exception, and `page` text content equals the literal string (expose via the resolved value `{title_text}`).
  - `test_template_dir_unknown`: `template_dir("nope")` raises `KeyError`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Build the template and `cover.py`.
- [ ] **Step 4:** Tests pass; export ONE ≤512px JPEG of the test cover to the scratchpad and compare it side by side with a ≤512px copy of the reference; adjust CSS until the layout matches.
- [ ] **Step 5:** Commit `engine: HTML cover template (cover-frame) rendered with Playwright`.

### Task 4: `cover` pipeline step

**Files:**
- Modify: `engine/autoeditaff/render.py:136-163` (`thumbnails` writes plain frames to `out_dir`, no `drawtext` title; remove the `title` key use)
- Modify: `engine/autoeditaff/pipeline.py` (`STEPS`, `RUNNERS`, `OUTPUTS`, `step_thumbnails`, new `step_cover`, summary)
- Modify: `engine/autoeditaff/templates/default.yaml` (`thumbnails.title` removed; new `cover:` block)
- Test: `engine/tests/test_cover.py`

**Interfaces:**
- Consumes: Task 1 `catalog.find`, `catalog.cover_title`; Task 2 `tagline.pick_tagline`; Task 3 `cover.render_covers`.
- Produces: `STEPS = [..., "thumbnails", "cover"]`; `OUTPUTS["cover"] = "cover.json"`; `cover.json` = `{"title", "tagline", "source", "start", "end", "needs_review", "edited", "template", "covers": [paths]}`; `summary.json["thumbnails"]` = cover paths when `cover.json` exists, else frame paths; `pipeline.merge_cover_state(old: dict | None, picked: dict) -> dict` (pure: if `old["edited"]` keep old `tagline`/`source`/`edited`, `needs_review: False`).

YAML:
```yaml
cover:
  enabled: true
  template: cover-frame
  provider: ollama          # only ollama for now; a cloud model can plug in here later
  quality: 92
```

`step_thumbnails` writes frames to `job.dir / "frames" / f"thumb{k}.jpg"`. `step_cover`: read job meta, `catalog.find(meta.get("product_id"), meta["product"])` → `cover_title`; if `cover.json` exists and `edited`, reuse it, else `pick_tagline(transcript, edl, product, tpl["cover"], tpl["llm"])`; render to `output_root / f"{stem}_thumb{k}.jpg"`; write `cover.json`. If `cover.enabled` is false, copy frames to those output paths instead. Disabled or not, the step never raises on LLM problems.

- [ ] **Step 1: Write failing tests** (monkeypatch `pick_tagline` and `render_covers` to fakes):
  - `test_merge_cover_state_keeps_edit`: old `{"tagline":"wangi mewah seharian","edited":True,"source":"transcript"}` + picked `{"text":"lain","source":"generated"}` → tagline stays `"wangi mewah seharian"`, `edited` True, `needs_review` False.
  - `test_merge_cover_state_fresh`: old `None` → tagline from picked, `edited` False.
  - `test_step_cover_llm_down_still_renders`: fake `pick_tagline` returns `source "none"`; job dir with minimal `job.json`, `transcript.json`, `edl.json`, `thumbnails.json` → `step_cover` returns, `cover.json["needs_review"] is True`, fake renderer was called with `tagline=None`.
  - `test_cover_in_steps`: `pipeline.STEPS[-1] == "cover"` and `"cover" in OUTPUTS`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Unit tests + ruff pass. Then real run on the IMG_6176 job: `uv run autoeditaff run --job <6176 job id> --from thumbnails`; print `cover.json` (title, tagline, source) and the 3 output sizes via a script; export one ≤512px cover to check.
- [ ] **Step 5:** Commit `engine: cover step (tagline + HTML template) after thumbnails`.

### Task 5: Backend endpoints

**Files:**
- Modify: `backend/app/main.py` (`ProductPatch`, `patch_product`, `job_detail`, new endpoints)
- Modify: `backend/app/worker.py` (pass `product_id` is already in args via `--product <id>`; nothing else unless `sync_from_summary` needs cover paths — it reads `summary["thumbnails"]`, which Task 4 now fills with covers)

**Interfaces:**
- Consumes: `cover.json` shape from Task 4; product files from Task 1.
- Produces:
  - `PATCH /api/products/{pid}` accepts `cover_title: str | None` (trimmed, 1-60 chars) and saves it.
  - `POST /api/products/{pid}/rerender-covers` → queues every non-running job with that `product_id` with `from_step="cover"`; returns `{"queued": n}`.
  - `GET /api/jobs/{jid}` adds `cover: {title, tagline, source, needs_review, edited} | null` from `cover.json`.
  - `PUT /api/jobs/{jid}/cover` body `{tagline: str | null, reset: bool = false}`: `reset` → set `edited: false` (tagline re-picked on run); else set `tagline`, `edited: true`, `needs_review: false`. Then queue the job with `from_step="cover"`. 409 if running, 404 if no `cover.json`.

- [ ] **Step 1:** Implement endpoints (backend has no test suite; follow existing patterns in `main.py`).
- [ ] **Step 2:** Verify with the dashboard running (`scripts\dashboard.ps1`): `Invoke-RestMethod` PUT a tagline on the 6176 job, wait for status `done`, GET the job and check `cover.tagline` and `cover.edited`; PATCH the product `cover_title`, POST rerender-covers, check `queued` ≥ 1.
- [ ] **Step 3:** Commit `backend: cover title/tagline editing and per-product cover re-render`.

### Task 6: Dashboard UI

**Files:**
- Modify: `web/src/lib/api.ts` (`Product.cover_title?`, `Job.cover?`, `STEPS` + `STEP_LABEL.cover = 'Cover'`)
- Modify: `web/src/pages/JobDetail.tsx` (cover card next to the Thumbnail card)
- Modify: `web/src/pages/Products.tsx` (cover title field + "Render ulang cover" button)

**Interfaces:**
- Consumes: Task 5 endpoints.

JobDetail cover card: shows title (read-only, with a link "Edit di Products" to the product), tagline input with Save and "Generate ulang" (reset) buttons, a badge `generated` when `source === "generated"`, and a warning badge "Perlu dicek" when `needs_review`. Saving shows the job as queued and refreshes thumbnails when done. Products page: an input for `cover_title` per product (placeholder = `name`), saved via PATCH, then a "Render ulang cover" button that calls rerender-covers and toasts `n video diantrikan`. Use existing components and styling; UI copy in Indonesian like the rest of the dashboard.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** `cd web; npm run build` → no type errors.
- [ ] **Step 3:** In the built-in browser at `http://localhost:8000`: edit a tagline on the 6176 job, wait for the cover to refresh, check the new tagline appears in the thumbnail picker (export one ≤512px copy only if needed); edit the HEURA HER cover title and re-render.
- [ ] **Step 4:** Commit `web: cover title and tagline editors`.

### Task 7: Docs and full check

**Files:**
- Modify: `CLAUDE.md` (per-job files: add `cover.json`; commands: `playwright install chromium` with `PLAYWRIGHT_BROWSERS_PATH`)
- Modify: `.claude/skills/affiliate-edit/SKILL.md` and `.claude/skills/ffmpeg-edit/SKILL.md` thumbnail sections (cover step, template folder contract)

- [ ] **Step 1:** Update docs.
- [ ] **Step 2:** `cd engine; uv run pytest -q; uv run ruff check autoeditaff tests` → all pass. Run the whole pipeline on one fresh HEURA Way Back Home video (`--from thumbnails` on its job) and print its `cover.json`.
- [ ] **Step 3:** Commit `docs: cover step and HTML cover templates`.
