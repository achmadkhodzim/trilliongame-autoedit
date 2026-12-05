# Download with the cover inside Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One Download button per finished edit that gives `<file name>_<n>.mp4` with the chosen cover as its first 3 frames.

**Architecture:** The engine gets a `download` CLI command that encodes cover + render into one file (FFmpeg NVENC, template export settings). The backend names each finished edit once (`file_name` on the job, from a per-stem counter in SQLite), builds the download on demand through the engine, keeps it in the job's work dir and rebuilds it when the render or chosen cover changes. The web job page swaps its two download buttons for one; the Products page gets a File name field.

**Tech Stack:** Python 3.12 + uv, pytest, ruff; FastAPI + SQLite; FFmpeg h264_nvenc; React 19 + TanStack Query + Tailwind (no React test harness: UI is checked in the browser).

**Spec:** `docs/superpowers/specs/2026-12-05-download-with-cover-design.md`

## Global Constraints

- Cover = the first **3 frames at the render's fps**, silent, then the render; A/V in sync.
- Encode with the job template's `output` settings: `video_codec`, `nvenc_preset`, `cq`, `max_bitrate`, `audio_bitrate` (same args shape as `render.build_command`).
- Folding: NFKD, drop combining marks, lowercase, keep only `a-z0-9`, cut to **40** characters. "Rider Vest - Singlet Pria" → `ridervestsingletpria`; "L’Oréal Paris" → `lorealparis`.
- File name = `<stem>_<n>`, e.g. `shampoosunsilkpouch_1`; download served as `<stem>_<n>.mp4`.
- A name is never handed out twice; a re-render keeps it; the render, output folder and Files page do not change.
- Kept as `work/<job>/download.mp4` + `work/<job>/download.json`.
- Never read media files; never read `.env`. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; never commit `engine/autoeditaff/llm.py` or `.superpowers/`.
- UI copy is English.

**Plan refinement of the spec (ruled while planning, to keep the anti-goal):** the counter is keyed by the **stem**, not the product id, and the job stores its whole name (`file_name TEXT`, e.g. `ridervestsingletpria_3`) instead of a bare number. Two products can then share a stem without ever producing the same name. When a product's file name is edited, its edits that were **never downloaded** are renamed from the new stem's counter; downloaded ones keep their name.

## Review Focus

- A file name typed as only symbols/spaces (e.g. `"--- "`) → stored empty, the default stem is used, never `_1.mp4`.
- Picking a different cover after a download → the next download is rebuilt with the new cover (not the cached file).
- Re-render after a download (same output path, new file) → rebuilt.
- Two Download clicks at once → one build; both get the same file.
- Switching an edit's product → it gets the next name of the new stem; its old name is not handed out again.

---

### Task 1: Engine `download` command

**Files:**
- Create: `engine/autoeditaff/package.py`
- Modify: `engine/autoeditaff/cli.py` (new subparser + dispatch)
- Test: `engine/tests/test_package.py`

**Interfaces:**
- Produces: `package.build_command(video: Path, cover: Path, out: Path, info: dict, out_cfg: dict, frames: int = 3) -> list[str]` (ffmpeg args after `ffmpeg`, `info` = `media.probe(video)` with `width`, `height`, `fps`, `has_audio`), and `package.make_download(video: Path, cover: Path, out: Path, out_cfg: dict, frames: int = 3) -> dict` returning `{"path", "duration", "cover_frames"}`.
- Produces CLI: `autoeditaff download --job <id> --cover <path> --out <path>` → prints that dict as JSON (uses `_ctx(job)` for the template's `output`).

- [ ] **Step 1: Write the failing tests** in `engine/tests/test_package.py`:
  - `test_command_puts_cover_frames_first`: `build_command(Path("v.mp4"), Path("c.jpg"), Path("o.mp4"), {"width": 1080, "height": 1920, "fps": 30.0, "has_audio": True}, {"video_codec": "h264_nvenc", "nvenc_preset": "p6", "cq": 21, "max_bitrate": "10M", "audio_bitrate": "192k"})` → the filter graph text contains `concat=n=2:v=1:a=1`, contains `scale=1080:1920`, contains `trim=end_frame=3` (or equivalent pinning exactly 3 frames), the args contain `-c:v h264_nvenc`, `-cq 21`, `-b:a 192k`.
  - `test_download_starts_on_the_cover` (real ffmpeg, `libx264` in `out_cfg` so it runs without a GPU): make a 1 s 320×568 30 fps `testsrc` video with a sine audio track and a solid red 320×568 JPEG in `tmp_path` via `media.run_ffmpeg`; run `make_download`; assert `result["cover_frames"] == 3`, probed duration ≈ 1.0 + 3/30 (±0.05), output has an audio stream, frame 0 decoded to raw RGB has mean red > 200 and green/blue < 60, frame 3 does not.
- [ ] **Step 2:** Run `cd engine; uv run pytest tests/test_package.py -q` — Expected: FAIL (`No module named 'autoeditaff.package'`).
- [ ] **Step 3: Implement** `package.py`. Cover input: `-loop 1 -framerate <fps> -i cover`, scaled to cover the render size and center-cropped (`scale=W:H:force_original_aspect_ratio=increase,crop=W:H,setsar=1,format=yuv420p`), cut to exactly `frames` frames; silence for the same length from `anullsrc` (48 kHz stereo); concat with the render; if `has_audio` is false, give the render silence too. Encoder args as in `render.build_command` (`-tune hq -rc vbr -b:v 0 -bufsize 32M -profile:v high -pix_fmt yuv420p -c:a aac -movflags +faststart`), `-r <fps>`. Add `has_audio` to what `make_download` reads from `media.probe` if probe lacks it (add the field to `media.probe` if needed). CLI: `download` subparser, dispatch resolves the job, runs `make_download` with `_ctx(job)[1]["output"]`, `_print`s the result.
- [ ] **Step 4:** Run `cd engine; uv run pytest -q; uv run ruff check autoeditaff tests` — Expected: all pass, ruff clean.
- [ ] **Step 5: Commit** `engine/autoeditaff/package.py engine/autoeditaff/cli.py engine/tests/test_package.py` (+ `media.py` if touched): "engine: download command puts the chosen cover as the first 3 frames".

### Task 2: Backend file names and numbering

**Files:**
- Create: `backend/app/filenames.py`
- Modify: `backend/app/db.py` (column, table, assign, backfill in `init`), `backend/app/worker.py` (assign on done), `backend/app/main.py` (product switch clears the name; product PATCH `file_name`; products list adds `file_stem`)
- Test: `backend/tests/test_filenames.py`

**Interfaces:**
- Produces: `filenames.fold(text: str) -> str`; `filenames.product_stem(p: dict | None, product_name: str | None) -> str | None` (stored `file_name` if non-empty, else `fold(p["name"])`, else `fold(product_name)`, `None` if all empty); `db.assign_file_name(jid: str, stem: str) -> str` (atomic: bump `file_counters(stem TEXT PRIMARY KEY, last INTEGER NOT NULL)`, set `jobs.file_name = f"{stem}_{n}"`, return it); `db.assign_missing_file_names(stem_of: Callable[[dict], str | None]) -> int` (done jobs with `file_name IS NULL`, in `finished` order).
- Produces API: `PATCH /api/products/{pid}` accepts `file_name: str | None`; `GET /api/products` items gain `file_stem: str | None`.

- [ ] **Step 1: Write the failing tests** (`backend/tests/test_filenames.py`, real SQLite under `tmp_path` via `MEDIA_ROOT`, `db.init()`):
  - `test_fold`: `fold("Rider Vest - Singlet Pria") == "ridervestsingletpria"`, `fold("L’Oréal Paris") == "lorealparis"`, `fold("--- ") == ""`, `len(fold("a" * 60)) == 40`.
  - `test_product_stem_prefers_the_typed_file_name`: `{"name": "Sunsilk Shampoo Pouch", "file_name": "shampoosunsilkpouch"}` → `"shampoosunsilkpouch"`; `file_name: ""` → `"sunsilkshampoopouch"`; no product, `product_name=None` → `None`.
  - `test_names_count_up_per_stem_and_are_never_reused`: assign `a` → `x_1`, `b` → `x_2`, delete job `b`, assign `c` → `x_3`; another stem `y` → `y_1`.
  - `test_backfill_numbers_in_finished_order`: three done jobs finished at t=3, 1, 2 → names `_1` for t=1, `_2` for t=2, `_3` for t=3; running again assigns nothing (returns 0).
  - `test_product_patch_file_name`: PATCH `{"file_name": "Shampoo Sunsilk!"}` stores `shampoosunsilk`; the product's done edit without `download.json` is renamed to `shampoosunsilk_1`; one with `download.json` keeps its name.
- [ ] **Step 2:** Run `cd backend; uv run pytest tests/test_filenames.py -q` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement.** `db.init` adds `jobs.file_name TEXT` and the `file_counters` table, then backfills with `filenames.product_stem` over `products.get(job.product_id)`. `worker.sync_from_summary` with `status="done"` assigns when the job has no name. The product-switch endpoint sets `file_name=None` in its `update_job` (the next done assigns from the new stem). PATCH folds and stores `file_name` (empty allowed = default), then renames that product's done edits whose work dir has no `download.json`.
- [ ] **Step 4:** Run `cd backend; uv run pytest -q; uv run ruff check app tests` — Expected: pass, clean.
- [ ] **Step 5: Commit** those files: "backend: each finished edit gets a file name from its product, never reused".

### Task 3: Backend download build and serve

**Files:**
- Create: `backend/app/downloads.py`
- Modify: `backend/app/main.py` (two routes)
- Test: `backend/tests/test_downloads.py`

**Interfaces:**
- Consumes: CLI `download --job --cover --out` (Task 1); `jobs.file_name` (Task 2).
- Produces: `downloads.prepare(job: dict) -> Path` (reuses `download.mp4` when `download.json` matches `{"output": path, "output_mtime", "cover": path, "cover_mtime"}`, else runs the engine with timeout 600 and writes `download.json`; a per-job `threading.Lock` makes a second caller wait and reuse); `POST /api/jobs/{id}/download` → `{"name": "<file_name or job id>.mp4", "url": "/api/jobs/{id}/download-file"}`; `GET /api/jobs/{id}/download-file` → the file with `Content-Disposition: attachment; filename="<name>.mp4"`. 409 `"no video yet"` without output, 409 `"no cover yet"` without thumbnails; cover = `thumbnails[chosen_thumb or 0]`.

- [ ] **Step 1: Write the failing tests** (fixture style of `test_timeline_api.py`: monkeypatched `db.get_job` and `worker.run_engine_sync`; the fake engine writes bytes to `--out` and records calls; output/cover are small text files in `tmp_path` standing in for media):
  - `test_first_download_builds_then_reuses`: two POSTs → one engine call; response name `ridervestsingletpria_3.mp4`.
  - `test_new_cover_rebuilds`: POST, set `chosen_thumb=1`, POST → two calls, the second with the second thumbnail path.
  - `test_rerender_rebuilds`: POST, rewrite the output file with a later mtime (`os.utime`), POST → two calls.
  - `test_parallel_clicks_build_once`: two threads POST at once with a slow fake engine → one call.
  - `test_file_is_served_with_the_name`: GET download-file → 200, `content-disposition` contains `ridervestsingletpria_3.mp4`.
  - `test_refused_without_video_or_cover`: output None → 409; thumbnails `[]` → 409.
- [ ] **Step 2:** Run `cd backend; uv run pytest tests/test_downloads.py -q` — Expected: FAIL.
- [ ] **Step 3: Implement** `downloads.py` and the routes (sync `def` routes, so FastAPI runs them in its thread pool). Paths through `_in_media`.
- [ ] **Step 4:** Run `cd backend; uv run pytest -q; uv run ruff check app tests` — Expected: pass, clean.
- [ ] **Step 5: Commit**: "backend: Download builds one file with the cover inside and keeps it".

### Task 4: Web — one Download button and the File name field

**Files:**
- Modify: `web/src/lib/api.ts` (`Job.file_name?: string | null`; `Product.file_name?: string | null`, `Product.file_stem?: string | null`), `web/src/pages/JobDetail.tsx` (lines ~152-165), `web/src/pages/Products.tsx` (product editor near the name field, ~line 409)

**Interfaces:**
- Consumes: the Task 2 and Task 3 API.

- [ ] **Step 1: Job page.** Replace the Video + Thumbnail buttons with one full-width `Download` button (lucide `Download`; `Loader2` spinning and label "Preparing…" while pending). Click → `api.post` the download route → create a temporary `<a href={url} download={name}>`, click it, remove it. Error → `toast.error(message)`. Under the button, muted `text-xs`: the name it will download as, when `job.file_name` is set (`Downloads as ridervestsingletpria_3.mp4`).
- [ ] **Step 2: Products page.** Under the product name: a "File name" input (placeholder = `file_stem` when nothing is typed) with Save, PATCHing `{ file_name }`, and a muted line "Downloads as `<stem>`_1.mp4, _2.mp4 …". Saving invalidates the products query.
- [ ] **Step 3:** Run `cd web; npm run build; npx oxlint src; npm test` — Expected: build OK, no new lint findings in the changed files, 28 tests pass.
- [ ] **Step 4: Browser check** (new tab, pass `tabId`, close after; restart the backend only when the queue is idle): job page shows one Download; check the build without saving a file to the user's machine: `fetch` the POST route from the page (time it), then `fetch(url, {method: 'GET'})` and read only the `content-disposition` header (name `<stem>_<n>.mp4`) before aborting; a second POST returns at once; the button's spinner shows during the first build; Products page File name field saves and the preview line updates. Do not edit real products' file names without asking: use the default display only, or ask.
- [ ] **Step 5: Commit**: "web: one Download with the cover inside; product File name field".
