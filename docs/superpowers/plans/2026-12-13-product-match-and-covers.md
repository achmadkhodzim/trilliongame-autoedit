# Local-first product matching and product-showing covers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Batch takes get their product from the local transcript pick + local vision pick (Claude only when those disagree or fail, "check the product" when Claude is not sure), and covers find the product with richer reference photos and are redone when the product changes.

**Architecture:** A new engine module `match.py` (text pick, vision pick, pure `decide`) runs per job after probe + transcribe; the backend worker transcribes first, then calls `autoeditaff match --job`. A new engine module `refs.py` owns reference photos on disk (`MEDIA_ROOT/products/refs/<pid>/` for link + web photos, `MEDIA_ROOT/products/crops/<pid>/` for confirmed crops). The detect step compares crops to many references (max) with SigLIP 2 so400m.

**Tech Stack:** Python 3.12 engine (uv, transformers, Grounding DINO, SigLIP 2, Ollama, Claude CLI, `ddgs`), FastAPI backend, React web.

**Spec:** `docs/superpowers/specs/2026-12-13-product-match-and-covers-design.md` (evidence: `docs/match-study-2026-12-13.md`)

## Global Constraints

- Local text model `qwen3.5:9b` (Ollama, `think: false`); detector `IDEA-Research/grounding-dino-base`; image model `google/siglip2-so400m-patch16-512`. All already downloaded; engine runs with them offline.
- Matching frames: 0.5 fps, 640 px wide, best box per frame; product score = 75th percentile over crops of each crop's best similarity to that product's references.
- Matching references = the product's own confirmed crops + its Shopee photo. Never web photos (they made matching worse).
- Cover/detect references = own crops when they come from at least 2 different jobs; otherwise Shopee photo + each link's main photo + up to 8 web image-search photos.
- Link and web photos: ≤ 768 px JPEG, under `MEDIA_ROOT/products/refs/<product id>/`, fetched once per product and for links added later; nothing else from product pages is saved.
- Own crops: up to 5 per job, ≤ 384 px JPEG, under `MEDIA_ROOT/products/crops/<product id>/`, at most 40 per product (oldest dropped); a changed product moves them.
- Detect similarity calibration for so400m (measured in the study, best other product p75 median 0.61, right product 0.73): `sim_low: 0.60`, `sim_high: 0.75`.
- Claude never guesses for the owner: Claude not "high", or unavailable → `needs_product`. Claude here is `tpl["ai"]` **without** its local fallback; when `ai.provider` is not `claude-cli` the Claude step is skipped.
- `match_min` and `catalog.match_videos` are removed.
- Prompt rules (Indonesian): Whisper mishears brand names; several products named and a bundle on the list → the bundle.
- Never touch the owner's uncommitted files: `web/src/i18n/jobDetail.ts`, `web/src/components/ParagraphReview.tsx`, `web/src/lib/{cutParts,paragraph}*.ts`, `engine/autoeditaff/{align,relisten,retakes,titles,transcribe}.py`, their tests, `store/afstore/schema.sql`, `.claude/skills/*`. Stage only named paths; never `git add -A`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Checks: `cd engine; uv run pytest -q; uv run ruff check autoeditaff tests` · `cd backend; uv run pytest -q; uv run ruff check app tests` · `cd web; npm test; npx tsc --noEmit`.

## Review Focus

1. A job whose transcript is empty or has no speech (music-only take): text pick must return "none" without calling the model, and the job goes to Claude/needs_product, not crash. → Task 3 test `test_text_pick_empty_transcript`.
2. Ollama down or `qwen3.5:9b` missing: the text pick errors; matching continues to Claude instead of failing the job. → Task 3 test `test_decide_text_error_goes_to_claude`.
3. A product with no Shopee photo and no crops (new product added by name): matching scores it -1 and never picks it by vision; refs code must not crash on `ref_photo: None`. → Task 1 test `test_match_refs_without_photo`, Task 3 test `test_vision_scores_product_without_refs`.
4. Re-running a job that already saved crops (Redo, product changed twice): crops of that job are replaced, never duplicated across products. → Task 1 test `test_save_job_crops_moves_between_products`.
5. Web image search failing (no network, rate limit): detect still runs with Shopee + link photos, and the search is tried again next time. → Task 1 test `test_ensure_refs_search_failure_leaves_no_marker`.

---

### Task 1: Reference photo store (`refs.py`)

**Files:**
- Create: `engine/autoeditaff/refs.py`
- Modify: `engine/pyproject.toml` (add `ddgs` dependency; `uv lock`)
- Test: `engine/tests/test_refs.py`

**Interfaces:**
- Produces:
  - `refs_dir(pid: str) -> Path` = `catalog.catalog_dir() / "refs" / pid`; `crops_dir(pid: str) -> Path` = `catalog.catalog_dir() / "crops" / pid`
  - `ensure_refs(product: dict, fetch: Callable[[str], bytes] | None = None, search: Callable[[str, int], list[str]] | None = None) -> None` — saves each link's `image` (only URLs matching `https://[a-z0-9.-]+\.susercontent\.com/file/[A-Za-z0-9_-]+`) as `link_<item_id>.jpg` when missing; when `web.done` is missing, searches `product["name"]` for up to 8 image URLs, saves `web_<n>.jpg`, then writes `web.done`. Any single download failure is skipped; a search exception leaves no marker. Defaults: `httpx.get(url, timeout=15).content` and `ddgs.DDGS().images(query, max_results=n)` (image URL from `image`, else `thumbnail`).
  - `match_refs(product: dict) -> list[Path]` — own crops (all jobs) + `ref_photo` if it exists.
  - `cover_refs(product: dict) -> list[Path]` — own crops when they come from ≥ 2 distinct jobs; else `ref_photo` (if it exists) + `link_*.jpg` + `web_*.jpg`.
  - `save_job_crops(pid: str, job_id: str, crops: list[Image.Image]) -> list[Path]` — deletes `<job_id>_*.jpg` in every `crops/*/` dir, writes up to 5 as `<job_id>_<n>.jpg` (thumbnail 384 px, quality 90), then keeps the 40 newest files (mtime) in `crops/<pid>/`.
  - Job of a crop file = file stem before the last `_`.

- [ ] **Step 1: Write the failing tests** (`MEDIA_ROOT` via `monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))` like `test_catalog_db.py`; fake `fetch` returns a tiny JPEG's bytes; images made with `Image.new`)
  - `test_ensure_refs_saves_link_and_web_photos`: product with 2 links (one susercontent URL, one `None`), search returns 3 URLs → files `link_<item>.jpg` ×1, `web_0..2.jpg`, `web.done`; every saved image ≤ 768 px on both sides (source 2000×1000).
  - `test_ensure_refs_runs_search_once`: second call → search not called again; a new link → only that link fetched.
  - `test_ensure_refs_search_failure_leaves_no_marker`: search raises → no `web.done`, link photos still saved.
  - `test_cover_refs_prefers_own_crops_from_two_jobs`: crops from 1 job → result contains ref_photo + link + web; crops from jobs `J1`, `J2` → result is exactly those crop files.
  - `test_match_refs_without_photo`: `ref_photo: None`, no crops → `[]`; with crops → crops only; never web/link files.
  - `test_save_job_crops_moves_between_products`: save 6 crops for `J1` under `P1` → 5 files; then save 2 for `J1` under `P2` → `crops/P1` has none of `J1`, `crops/P2` has `J1_0.jpg`, `J1_1.jpg`; each ≤ 384 px.
  - `test_save_job_crops_keeps_40_newest`: 9 jobs × 5 crops with increasing mtimes → 40 files left, the oldest 5 gone.

- [ ] **Step 2: Run them to see them fail** — `cd engine; uv run pytest tests/test_refs.py -q` → FAIL, `ModuleNotFoundError: autoeditaff.refs`.

- [ ] **Step 3: Add `ddgs` to `engine/pyproject.toml` dependencies, `uv lock; uv sync`, then implement `refs.py`** per the Interfaces block (PIL `thumbnail` + `convert("RGB")`, JPEG quality 90; lazy-import `ddgs` and `httpx` inside the defaults).

- [ ] **Step 4: Run** `uv run pytest tests/test_refs.py -q; uv run ruff check autoeditaff tests` → PASS, clean.

- [ ] **Step 5: Commit** `engine/autoeditaff/refs.py engine/tests/test_refs.py engine/pyproject.toml engine/uv.lock` — "Engine: reference photo store (link, web and confirmed crops per product)".

### Task 2: Detect step compares against many references (so400m)

**Files:**
- Modify: `engine/autoeditaff/vision.py` (`analyze_products`, `score_frames`)
- Modify: `engine/autoeditaff/pipeline.py` (`step_detect`)
- Modify: `engine/autoeditaff/templates/default.yaml` (`detect:`)
- Test: `engine/tests/test_vision_refs.py`, existing vision/pipeline tests updated

**Interfaces:**
- Consumes: `refs.ensure_refs`, `refs.cover_refs` (Task 1).
- Produces:
  - `vision.ref_sims(crop_emb, ref_emb) -> list[float]` — per crop, max cosine over all references (both L2-normalised tensors, crops × refs).
  - `vision.analyze_products(video: Path, product: str, prompt: str, ref_photos: list[Path], cfg: dict) -> dict` — `ref_photos` empty = the old text-similarity path. The result's `"ref_photo"` key becomes `"ref_photos": [str, ...]`.
  - `score_frames(raw, fw, fh, has_ref, cfg, product, prompt, ref_photos: list[Path])`.

- [ ] **Step 1: Write the failing tests**
  - `test_ref_sims_takes_best_reference`: crops `[[1,0],[0,1]]`, refs `[[1,0],[0.6,0.8]]` → `[1.0, 0.8]`.
  - `test_step_detect_passes_cover_refs` (monkeypatch `vision.analyze_products`, `refs.ensure_refs`, `refs.cover_refs`, `llm.product_category`; job made the way other pipeline tests make one): `analyze_products` gets the list `cover_refs` returned; when `ensure_refs` raises, detect still runs; when the product is not in the catalog, it gets `[meta["ref_photo"]]` (or `[]` when that is None).
  - Update any test that reads `products.json["ref_photo"]` to `ref_photos`.

- [ ] **Step 2: Run** `uv run pytest tests/test_vision_refs.py -q` → FAIL (`ref_sims` missing).

- [ ] **Step 3: Implement.** `analyze_products` embeds all `ref_photos` once (batches of 32) and uses `ref_sims`. `step_detect`: `entry = catalog.find(meta.get("product_id"), meta["product"])`; if entry: `try: refs.ensure_refs(entry) except Exception as e: print(f"[detect] reference photos: {e!r}")`, `photos = refs.cover_refs(entry)`; else `photos = [Path(meta["ref_photo"])] if meta.get("ref_photo") else []`. Template `detect:`: `similarity_model: google/siglip2-so400m-patch16-512`, `sim_low: 0.60`, `sim_high: 0.75` (comments: "so400m, match study 2026-12-13: other product ~0.61, right ~0.73"), delete `match_min`. Grep `ref_photo` readers of `products.json` (`render.py`, `pipeline.py`) and switch them to `ref_photos`.

- [ ] **Step 4: Run** the whole engine suite and ruff → PASS, clean.

- [ ] **Step 5: Commit** — "Detect: compare frames with every reference photo (SigLIP 2 so400m, recalibrated)".

### Task 3: Matcher (`match.py`) and the `match --job` command

**Files:**
- Create: `engine/autoeditaff/match.py`
- Modify: `engine/autoeditaff/cli.py` (`match`, `batch`; delete the old video-list `match` path)
- Modify: `engine/autoeditaff/catalog.py` (delete `match_videos`)
- Modify: `engine/autoeditaff/templates/default.yaml` (new `match:` section)
- Test: `engine/tests/test_match.py`

**Interfaces:**
- Consumes: `refs.match_refs` (Task 1); `vision.Detector`, `vision.Similarity`, `vision._crop`, `vision.ref_sims` (Task 2); `llm.chat_json`, `llm.LLMError`; `cli._match_prompt(prods, tpl)` (move it into `match.py` as `detector_prompt(products, tpl)`).
- Produces:
  - Template:
    ```yaml
    match:                       # which catalog product a batch take shows (match study 2026-12-13)
      text_model: qwen3.5:9b     # local model reading the transcript (Ollama)
      detector: IDEA-Research/grounding-dino-base
      similarity_model: google/siglip2-so400m-patch16-512
      fps: 0.5
      width: 640
    ```
  - `text_pick(transcript: dict, products: list[dict], cfg: dict) -> dict` → `{"product": pid|None, "confidence": "high"|"medium"|"low"|None, "evidence": str, "error": str|None}`. Empty transcript text → `{"product": None, "confidence": None, ...}` without calling the model. An id not among `products` → `None`. Model errors (any exception) → `error` set, `product` None. Prompt: the study's (`scripts/match_study/transcript_arm.py` `SYSTEM` + user text, candidate lines `id: name | title[:120]`, transcript[:5000]) plus the rule "Kalau pembicara menyebut beberapa produk dan ada produk bundling/paket di daftar, pilih bundling itu."
  - `vision_pick(video: Path, products: list[dict], prompt: str, mcfg: dict, dcfg: dict, seen: Path | None) -> dict` → `{"product": pid|None, "scores": {pid: float}, "margin": float, "crops": int, "error": str|None}`; a product without references scores `-1.0`; no crops → product None; saves the highest-detector-score crop to `seen` (JPEG) when given. Uses `dcfg["box_threshold"]`, `dcfg["text_threshold"]`.
  - `decide(text: dict, vision: dict, ask_claude: Callable[[], dict] | None, candidates: list[str]) -> dict` → `{"product": pid|None, "decided_by": "agree"|"claude"|"ask", "text": text, "vision": vision, "claude": dict|None, "guesses": [pid, ...]}`. Rules: text and vision name the same pid → "agree" (Claude not called). Otherwise `ask_claude()` (exception → `{"product": None, "error": ...}`); a candidate pid with confidence "high" → "claude"; else product None, "ask". `guesses` = distinct non-None picks in order text, vision, claude.
  - `match_job(job: Job, products: list[dict], tpl: dict) -> dict` — text pick (cfg `{**tpl["llm"], "provider": "ollama", "model": tpl["match"]["text_model"], "think": False}`, `unload=True`), then vision pick (seen = `job.dir / "product_seen.jpg"`, `gpu.free()` after), then `decide` with `ask_claude` = `text_pick` on `{k: v for k, v in tpl["ai"].items() if k != "fallback"}` when `tpl.get("ai", {}).get("provider") == "claude-cli"`, else None. Adds `"name"` of the chosen product. Writes `match.json` in the job dir and returns it.
  - CLI: `autoeditaff match --job <id> --products P0001 P0002 ...` prints `match_job`'s result. `batch` becomes: per video `create_job(video, "produk", ...)`, run `probe,transcribe`, `match_job`; product → `pipeline.set_product(job, entry)` then `pipeline.run(job)`; none → result row `{"video", "job", "needs_product": True, "guesses": [...]}`.
  - `pipeline.set_product(job: Job, entry: dict) -> None` — writes `product`, `product_id`, `ref_photo` into `job.json`.

- [ ] **Step 1: Write the failing tests** (pure functions with fakes; no models loaded)
  - `test_decide_agree_skips_claude`: text P1, vision P1, `ask_claude` raises if called → product P1, "agree", claude None.
  - `test_decide_disagree_claude_high`: text P1, vision P2, claude `{"product": "P2", "confidence": "high"}` → P2, "claude", guesses `["P1", "P2"]`.
  - `test_decide_claude_not_sure_asks`: claude medium → product None, "ask", guesses `["P1", "P2"]` (claude P2 not repeated).
  - `test_decide_text_error_goes_to_claude`: text `{"product": None, "error": "connection refused"}`, vision P2, claude high P2 → P2, "claude".
  - `test_decide_no_claude_asks`: `ask_claude=None`, disagree → "ask".
  - `test_decide_claude_pid_not_candidate`: claude high "P9" not in candidates → "ask".
  - `test_text_pick_empty_transcript` (monkeypatch `llm.chat_json` to raise if called) → product None, error None.
  - `test_text_pick_rejects_unknown_id` (chat_json returns `{"product": "P9", ...}`) → product None; `test_text_pick_prompt_has_bundle_rule`: captured user text contains "bundling" and every candidate line `P1: <name> | <title>`.
  - `test_vision_scores_product_without_refs`: monkeypatch `refs.match_refs` (P2 → `[]`), Detector/Similarity fakes returning fixed embeddings → `scores["P2"] == -1.0`, product is P1.

- [ ] **Step 2: Run** `uv run pytest tests/test_match.py -q` → FAIL (`autoeditaff.match` missing).

- [ ] **Step 3: Implement** `match.py`, the template section, `pipeline.set_product`, the CLI changes; delete `catalog.match_videos`, `cli._match_prompt`, `--crops-dir`, `last_match.json` writing. Products for `match --job` come from `catalog.get(pid, llm.main(tpl))`; a product with no `ref_photo` is allowed now.

- [ ] **Step 4: Run** the engine suite and ruff → PASS, clean. Then a live smoke check on one study take (no dashboard job touched): create a scratch job with `uv run autoeditaff run <a take from media/study/match/set.json> --product produk --steps probe,transcribe --job-id _matchsmoke`, then `uv run autoeditaff match --job _matchsmoke --products <its candidates>` → JSON with `decided_by` and the truth product; delete the scratch work dir afterwards (Recycle Bin).

- [ ] **Step 5: Commit** — "Match: local transcript + local vision, Claude only when they disagree".

### Task 4: Worker transcribes first, then matches

**Files:**
- Modify: `backend/app/worker.py` (`run_match`, `_needs_product`, new helpers)
- Modify: `backend/app/main.py` (`set_job_product`, `change_job_product` use the helper)
- Modify: `backend/tests/test_match_candidates.py`
- Test: `backend/tests/test_match_flow.py`

**Interfaces:**
- Consumes: engine `match --job <id> --products ...` JSON (Task 3), engine `run ... --steps probe,transcribe`, `guess-product`.
- Produces:
  - `worker.set_meta_product(jid: str, pid: str, name: str, ref_photo: str | None) -> None` — the `job.json` update now duplicated in two endpoints.
  - `worker._transcribe_only(j: dict) -> bool` — the probe+transcribe run lifted out of `_needs_product` (status `running`, step `transcribe`; False on failure or cancel, which it handles as today).
  - `run_match(jobs)`: per job with live candidates: `_transcribe_only`; then `run_engine_sync(["match", "--job", jid, "--products", *cands], timeout=900)`; a product → `set_meta_product`, `update_job(status="queued", product_id, product_name, match_info=result)`; none → `_needs_product(j, result)`. Engine error → job `failed` with `match: <error>` as today.
  - `_needs_product(j, m)` no longer transcribes (already done) and no longer moves `product_seen.jpg` (the engine writes it into the job dir); it runs `guess-product` and stores `match_info = {**m, "guess": guess}`.
  - Status while matching: step `"match"`.

- [ ] **Step 1: Write the failing tests** (fake `_popen` / `run_engine_sync` that record argv and return canned JSON, as `test_match_candidates.py` does)
  - `test_match_transcribes_then_matches`: argv order is `run … --steps probe,transcribe` then `match --job <id> --products P0052`.
  - `test_match_found_queues_with_product`: match returns `{"product": "P0052", "decided_by": "agree", …}` → job `queued`, `product_id` P0052, `job.json` has `product_id` P0052 and the product's `ref_photo`, `match_info.decided_by == "agree"`.
  - `test_match_not_sure_needs_product`: match returns `{"product": None, "decided_by": "ask", "guesses": ["P1", "P2"]}` → `needs_product`, `match_info.guesses == ["P1", "P2"]`, `match_info.guess` from guess-product, transcribe ran once.
  - Update `test_match_candidates.py` (deleted candidate dropped) to the new argv.

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_match_flow.py tests/test_match_candidates.py -q` → FAIL.

- [ ] **Step 3: Implement**; `set_job_product` and `change_job_product` call `worker.set_meta_product`.

- [ ] **Step 4: Run** backend suite + ruff → PASS, clean.

- [ ] **Step 5: Commit** — "Worker: transcribe first, then match with the new matcher".

### Task 5: Product change redoes product search; confirmed crops are saved

**Files:**
- Modify: `engine/autoeditaff/cli.py` (new `save-crops` command), `engine/autoeditaff/pipeline.py` (`save_crops(job) -> dict`)
- Modify: `backend/app/main.py` (`change_job_product`, `set_job_product`, `set_ready`, `download_file`), `backend/app/worker.py` (after a successful `run_job`)
- Test: `engine/tests/test_save_crops.py`, `backend/tests/test_product_confirm.py`

**Interfaces:**
- Consumes: `refs.save_job_crops` (Task 1), `vision.FrameGrabber`, `worker.set_meta_product` (Task 4).
- Produces:
  - `pipeline.pick_crop_frames(products: dict, sim_low: float, min_vis: float, n: int = 5, gap: float = 2.0) -> list[dict]` — frames with a box, `sim >= sim_low` and `vis >= min_vis` (`detect.min_visibility`), highest `vis` first, at least `gap` s apart, at most `n`.
  - `pipeline.save_crops(job) -> dict` → `{"saved": int, "product_id": pid|None}`: needs `products.json` whose `product` equals `job.json["product"]` and a `product_id`; else `{"saved": 0, ...}`. Grabs those frames at `detect.analysis_width`, crops the normalised box (10 % margin), `refs.save_job_crops(pid, job_id, crops)`.
  - CLI `autoeditaff save-crops --job <id>`.
  - `worker.save_crops_soon(jid: str) -> None` — daemon thread running `run_engine_sync(["save-crops", "--job", jid], timeout=180)`, errors printed, never raised.
  - `match_info["confirmed"] = True` marks a product a person chose.

- [ ] **Step 1: Write the failing tests**
  - Engine `test_pick_crop_frames`: frames at t=0,1,3,6,9 with vis .9,.8,.7,.6,.1 and sims .8,.8,.5,.8,.8 (sim_low .6, min_vis .2) → times `[0, 6]` (t=1 too close to t=0, t=3 not similar enough, t=9 barely visible); `n=1` → `[0]`.
  - Engine `test_save_crops_skips_stale_detection`: `products.json["product"] != job.json["product"]` → `{"saved": 0}` and `save_job_crops` not called.
  - Backend `test_change_product_redoes_detect`: after `POST /api/jobs/{id}/change-product`, `products.json` is gone, job queued `from_step="captions"`, `match_info.confirmed` True.
  - Backend `test_set_product_marks_confirmed`: needs_product job → `/product` → `match_info.confirmed` True (other match_info keys kept).
  - Backend `test_ready_saves_crops` / `test_download_saves_crops` / `test_finished_confirmed_job_saves_crops`: `worker.save_crops_soon` monkeypatched → called with the job id; a finished job without `confirmed` → not called.

- [ ] **Step 2: Run** the new tests → FAIL.

- [ ] **Step 3: Implement.** `change_job_product`: `(d / "products.json").unlink(missing_ok=True)` before `_queue_job` (the non-forced pass reruns `detect`; `hook.json` and `review.json` exist so the cut and hook stay). `run_job`: after a successful finish, `if (job.get("match_info") or {}).get("confirmed"): save_crops_soon(jid)`. `set_ready` (when `ready` true) and `download_file` (counted GET) call `worker.save_crops_soon(jid)`.

- [ ] **Step 4: Run** engine + backend suites and ruff → PASS, clean.

- [ ] **Step 5: Commit** — "Product change redoes the product search; confirmed takes become reference crops".

### Task 6: Covers whose frame does not show the product are flagged

**Files:**
- Modify: `engine/autoeditaff/pipeline.py` (`step_cover`)
- Test: `engine/tests/test_cover.py`

**Interfaces:**
- Consumes: `thumbnails.json` entries' `product_confirmed`.
- Produces: `cover.json["product_shown"]: list[bool]` (per cover, from thumbnails.json; `[]` when missing); `needs_review` becomes True when `product_shown` is non-empty and `product_shown[0]` is False. Kept through `more_covers` untouched.

- [ ] **Step 1: Write the failing tests** in `test_cover.py` (same setup as its existing step_cover tests): thumbnails `[{"product_confirmed": False}, {"product_confirmed": True}]` → `cover.json["product_shown"] == [False, True]`, `needs_review` True; all True → `needs_review` as the tagline decided.

- [ ] **Step 2: Run** → FAIL.  **Step 3: Implement.**  **Step 4: Run** engine suite → PASS.

- [ ] **Step 5: Commit** — "Cover: flag for review when the first cover does not show the product".

### Task 7: Quick picks on the "check the product" card

**Files:**
- Create: `web/src/i18n/matchPicks.ts` (EN + ID strings; `jobDetail.ts` is the owner's uncommitted file and stays untouched)
- Modify: `web/src/lib/api.ts` (`match_info` type), `web/src/pages/JobDetail.tsx` (`NeedsProduct`)
- Test: `web/src/lib/matchPicks.test.ts`, `web/src/lib/matchPicks.ts`

**Interfaces:**
- Consumes: `match_info.guesses: string[]`, `match_info.decided_by`, `match_info.text|vision|claude: {product, confidence?, evidence?}` (Tasks 3–4); `GET /api/products` data already loaded by `ProductSearch` (reuse its query hook).
- Produces: `matchGuesses(m: Job['match_info'], products: {id: string; name: string}[]) -> {id: string; name: string; by: ('text'|'vision'|'claude')[]}[]` — one entry per guessed pid in `guesses` order, `by` = which methods named it, unknown pids dropped.

- [ ] **Step 1: Write the failing test** `matchGuesses`: guesses `["P1","P2"]`, text P1, vision P2, claude P2, products P1/P2 → `[{id:"P1",name:…,by:["text"]},{id:"P2",name:…,by:["vision","claude"]}]`; a pid not in products dropped; `null` match_info → `[]`.

- [ ] **Step 2: Run** `cd web; npx vitest run src/lib/matchPicks.test.ts` → FAIL.

- [ ] **Step 3: Implement** `matchGuesses`; in `NeedsProduct`, above the link form, one button per guess (product name + small "transkrip / gambar / Claude" note from `by`) calling `save.mutate(id)`; drop the old `closest(...)` line (old `scores` array is gone). Strings (ID): "Tebakan AI — pilih kalau benar", "transkrip", "gambar", "Claude"; (EN): "AI guesses — pick one if right", "transcript", "picture", "Claude". `api.ts`: `match_info` gains `decided_by?`, `guesses?: string[]`, `text?|vision?|claude?: { product?: string | null; confidence?: string | null }`, `confirmed?: boolean`; drop `scores`, `found`, `margin`, `confident`, `name` only if nothing else reads them (grep).

- [ ] **Step 4: Run** `npm test; npx tsc --noEmit; npm run build` → PASS, build OK.

- [ ] **Step 5: Commit** — "Needs-product card: one-tap AI guesses".

### Task 8: List jobs whose covers were picked for an old product

**Files:**
- Create: `backend/app/stale_covers.py` (`python -m app.stale_covers [--redo ID ...]`)
- Test: `backend/tests/test_stale_covers.py`
- Modify: `CLAUDE.md` (one command line under Commands; note `qwen3.5:9b` must be pulled for matching)

**Interfaces:**
- Produces: `stale_jobs() -> list[dict]` — finished jobs whose `products.json["product"]` differs from `job.json["product"]`: `{id, product_name, detected_for}`. `--redo ID…` does exactly what `change_job_product` does after the product switch (delete `products.json`, unlink an unedited `cover.json`, queue from `captions`) for those ids only; without `--redo` it only prints.

- [ ] **Step 1: Write the failing test**: two jobs in a temp work dir, one with matching names, one stale → `stale_jobs()` returns only the stale one; `--redo` on it removes its `products.json` and queues it from `captions`.
- [ ] **Step 2: Run** → FAIL.  **Step 3: Implement** (reuse `main._queue_job` logic via a shared helper in `worker` if `main` cannot be imported cleanly).  **Step 4: Run** backend suite + ruff → PASS.
- [ ] **Step 5: Commit** — "List (and on request redo) covers picked for a job's old product".

After Task 8: print the stale list for the owner (no redo — the owner decides), and say the dashboard needs a restart (engine + backend changed) once no jobs or helper runs are going.
