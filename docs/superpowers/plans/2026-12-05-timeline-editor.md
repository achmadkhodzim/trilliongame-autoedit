# Timeline Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Fix on the timeline" redo option in the job's Redo tab: the user cuts / puts back parts of the original take by words or by dragging clip edges, previews instantly in the browser from a low-res copy, and Save renders exactly that.

**Architecture:** Hand edits are `fixes.json` items (`cut` / `restore`, `"by": "timeline"`) applied hard, last, in the one place every EDL is built (`pipeline._build_edl`). The engine does all interval math and file work (new pure module `handedit.py`, CLI commands `timeline-data`, `timeline-save`, `timeline-reset`, `preview`); the backend wraps them (sync engine calls, a background preview maker, range-served preview file); the web app holds a pure timeline model (`web/src/lib/timeline.ts`) and the editor UI.

**Tech Stack:** Python 3.12 engine (uv, pytest, ruff), FFmpeg h264_nvenc; FastAPI backend (Starlette 1.10 FileResponse serves HTTP Range); React 19 + TanStack Query + Tailwind/shadcn web app; Node 26 built-in test runner (`node --test`, native TS type stripping) for the web model, no new npm packages.

**Spec:** `docs/superpowers/specs/2026-12-05-timeline-editor-design.md`

## Global Constraints

- Never reorder scenes; the timeline only keeps or cuts parts of one take, in filmed order.
- No change to the automatic edit: nothing runs or is created for a job until the user opens its timeline.
- All paths through `MEDIA_ROOT`; the preview copy is `$MEDIA_ROOT/work/<job>/preview.mp4`. Source `.MOV` files are never served to the browser.
- Times in all data and fixes are source-take seconds; finished-video times are computed in the browser.
- UI copy in English. Button/labels fixed by the spec: "Fix on the timeline", "Save & render", "Discard", "Reset to automatic cut", "Remove hook", "Wait for the current run to finish", "Original take not found", "Undo", "Redo".
- Preview: short side 540 px, same static 9:16 crop as the render's `base_crop`, CFR at the probed fps, keyframe every ~0.5 s, AAC audio, HDR tonemapped with `media.sdr_prefix`.
- Save / reset / removing a timeline fix: re-run from `edl` (from `hook` when hook removal changed) with the cut review skipped for that one run; 409 while the job is queued or running.
- "Exactly what was previewed" = same kept source ranges in the same order; `build_edl`'s splitting, zooms, fades, flash, end card are allowed.
- Never read media files yourself (video/audio/images); check results through JSON and `ffprobe -v error` one-liners.
- Never commit `engine/autoeditaff/llm.py` (user's own uncommitted change). Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Do not Save, reset or re-render any of the user's real jobs during verification without asking the user first; verify on a copy-free path (Discard) or ask.
- Checks: engine `cd engine; uv run pytest -q; uv run ruff check autoeditaff tests`; backend `cd backend; uv run pytest -q; uv run ruff check app tests`; web `cd web; npm test; npm run build; npm run lint`.

## Review Focus

1. A full re-run from `retakes`/`trim` (e.g. a bulk re-render) after hand edits: the user expects their edits still in the video, edges unchanged. Pinned in Task 2 (`test_hand_edits_survive_a_replanned_trim`).
2. Seeking in the preview over the LAN (Safari/Chrome need HTTP 206 for `<video>` seeking). Pinned in Task 4 (`test_preview_is_served_with_range`).
3. A job whose original take was moved or deleted (IMG_6169 / IMG_6178 today): the timeline opens view-only with "Original take not found", no crash. Pinned in Task 4 (`test_status_no_source`) and Task 3 (`timeline-data` reports `source_missing`).
4. Dragging an edge away and back to where it was (or float noise from the browser): Save must create no fixes and queue nothing. Pinned in Task 1 (`test_diff_ignores_slivers`) and Task 5 (`same keep after drag back is unchanged`).
5. iPhone HDR takes: the preview must be tonemapped, or colours look washed out and the user misjudges the cut. Pinned in Task 3 (`test_preview_command_tonemaps_hdr`).

---

### Task 1: Engine hand-edit model (`handedit.py`)

**Files:**
- Create: `engine/autoeditaff/handedit.py`
- Test: `engine/tests/test_handedit.py`

**Interfaces:**
- Produces (all pure; `Interval = tuple[float, float]`, ranges sorted, merged, clamped to `[0, duration]`):
  - `BY = "timeline"`
  - `MIN_SLIVER = 0.02` (differences shorter than this are ignored)
  - `normalize(ranges: list[Interval], duration: float | None = None) -> list[Interval]` — sort, merge touching/overlapping, clamp, drop pieces `< MIN_SLIVER`.
  - `subtract(a, b) -> list[Interval]`, `union(a, b) -> list[Interval]`
  - `hand_items(fixes: dict | None) -> list[dict]` — items with `by == "timeline"`.
  - `hand_cuts(fixes) -> list[Interval]`, `hand_restores(fixes) -> list[Interval]`
  - `apply(keep: list[list[float]] | list[Interval], fixes: dict | None, duration: float) -> list[list[float]]` — `normalize(union(subtract(keep, cuts), restores))`, returned as lists of 3-decimal floats (EDL style).
  - `diff(current: list[Interval], target: list[Interval]) -> tuple[list[Interval], list[Interval]]` — `(new_cuts, new_restores)` = `(current − target, target − current)`, each normalized (slivers dropped).
  - `merge(fixes: dict | None, new_cuts, new_restores, words: list[dict], hook_off: bool = False) -> dict` — returns a new fixes dict. Non-timeline items untouched. Timeline cut set becomes `normalize(union(subtract(C0, Rn), Cn))`, restore set `normalize(union(subtract(R0, Cn), Rn))`; items rebuilt from those sets (one item per range), ordered: cuts by start, then restores by start, then a hook_off item; other items first, in their old order. `hook_off=True` adds one `{"kind": "hook_off", "by": "timeline"}` item if none exists.
  - `reset(fixes: dict | None) -> dict` — fixes without timeline items.
  - Item shape (same as notefix items plus `by`): `{"id": str, "kind": "cut"|"restore"|"hook_off", "src": [s, e] | None, "text": str, "new_text": None, "label": str, "by": "timeline"}`; `id` = sha1 of `f"timeline:{kind}:{s:.3f}:{e:.3f}"`[:10]; `text` = words whose midpoint is inside the range, joined by spaces; `label` = `Cut “<text>” (take 0:12.3–0:13.1)` / `Put back “<text>” (take …)` / `Remove the hook`; empty text → `Cut a pause (take …)` / `Put back a pause (take …)`. Times formatted `m:ss.d`.

- [ ] **Step 1: Write the failing tests**

```python
from autoeditaff import handedit as he

W = [{"w": w, "s": s, "e": s + 0.3} for w, s in [("cara", 10.0), ("minumnya", 10.4), ("gampang", 12.0)]]

def _fx(*items):
    return {"notes": [], "items": list(items)}

def test_apply_cuts_then_restores_hard():
    fx = he.merge(None, [(10.0, 10.8)], [(20.0, 21.0)], W)
    assert he.apply([[0.0, 15.0]], fx, 30.0) == [[0.0, 10.0], [10.8, 15.0], [20.0, 21.0]]

def test_apply_clamps_to_take():
    fx = he.merge(None, [], [(-1.0, 0.5), (29.5, 31.0)], W)
    assert he.apply([[5.0, 6.0]], fx, 30.0) == [[0.0, 0.5], [5.0, 6.0], [29.5, 30.0]]

def test_diff_ignores_slivers():
    assert he.diff([(1.0, 5.0)], [(1.0, 5.0 + 0.01)]) == ([], [])
    assert he.diff([(1.0, 5.0)], [(1.0, 4.0)]) == ([(4.0, 5.0)], [])

def test_newest_edit_wins_over_older_timeline_edit():
    fx = he.merge(None, [(10.0, 11.0)], [], W)
    fx = he.merge(fx, [], [(10.5, 11.0)], W)
    assert he.hand_cuts(fx) == [(10.0, 10.5)] and he.hand_restores(fx) == [(10.5, 11.0)]

def test_note_fixes_untouched_and_reset_keeps_them():
    note = {"id": "n1", "kind": "cut", "src": [1.0, 2.0], "text": "x", "new_text": None, "label": "x"}
    fx = he.merge(_fx(note), [(10.0, 10.8)], [], W, hook_off=True)
    assert note in fx["items"] and len(he.hand_items(fx)) == 2
    assert he.reset(fx)["items"] == [note]

def test_labels_name_the_words():
    fx = he.merge(None, [(10.0, 10.8)], [(11.0, 11.5)], W)
    labels = [i["label"] for i in he.hand_items(fx)]
    assert labels == ["Cut “cara minumnya” (take 0:10.0–0:10.8)", "Put back a pause (take 0:11.0–0:11.5)"]

def test_saving_the_preview_result_reproduces_it():
    """merge + apply on the engine's own keep gives exactly the kept list the user saw."""
    K = [(0.0, 9.0), (12.0, 20.0)]
    fx = he.merge(None, [(3.0, 4.0)], [(9.0, 10.0)], W)
    shown = [tuple(k) for k in he.apply(K, fx, 30.0)]
    target = [(0.0, 3.0), (3.5, 10.0), (12.0, 15.0), (16.0, 20.0)]
    cuts, restores = he.diff(shown, target)
    fx = he.merge(fx, cuts, restores, W)
    assert [tuple(k) for k in he.apply(K, fx, 30.0)] == target
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd engine; uv run pytest tests/test_handedit.py -q`
Expected: FAIL, `ModuleNotFoundError: autoeditaff.handedit`

- [ ] **Step 3: Implement `handedit.py`** with the interfaces above. Interval math is plain sorted-list sweeps; no dependency on `trim.py` (keep the module pure and importable by the CLI without numpy).

- [ ] **Step 4: Run the tests and ruff**

Run: `cd engine; uv run pytest tests/test_handedit.py -q; uv run ruff check autoeditaff tests`
Expected: all pass, ruff clean.

- [ ] **Step 5: Commit**

```bash
git add engine/autoeditaff/handedit.py engine/tests/test_handedit.py
git commit -m "handedit: hand edits from the timeline as hard cut / put-back ranges (newest wins, note fixes untouched)"
```

---

### Task 2: Pipeline applies hand edits last; review skip marker

**Files:**
- Modify: `engine/autoeditaff/notefix.py` (`cuts`, `restores`: lines ~324-330)
- Modify: `engine/autoeditaff/pipeline.py` (`_build_edl` ~195, `step_hook` ~172, `step_review` ~216 and the `r_drops` line ~282)
- Test: `engine/tests/test_handedit_pipeline.py`

**Interfaces:**
- Consumes: Task 1 `handedit.apply`, `hand_cuts`, `hand_restores`, `merge`.
- Produces:
  - `notefix.cuts(fixes)` / `notefix.restores(fixes)` skip items with `by == "timeline"` (those are applied hard in `_build_edl`, not softly in trim). `notefix.hook_off` still counts timeline `hook_off` items.
  - `pipeline._build_edl(job, meta, tpl, plan)` builds from `{**plan, "keep": handedit.apply(plan["keep"], _fixes(job), probe["duration"])}`.
  - `pipeline.SKIP_REVIEW = "skip_review.json"`: when present at the start of `step_review`, the step deletes it, touches no other file, and returns `{"status": "skipped", "note": "saved from the timeline"}`.
  - `step_review`: review drops inside hand ranges are ignored: `notefix.outside(drops, a["keeps"] + hand_cuts + hand_restores)`.
  - `step_hook`: `ex` also includes `handedit.hand_cuts(fx)`.

- [ ] **Step 1: Write the failing tests** (job on `tmp_path` via `monkeypatch.setenv("MEDIA_ROOT", ...)` and `job.open_job`, as in `tests/test_cover.py::_setup`; write minimal `probe.json`, `transcript.json`, `fixes.json`, `job.json`; template from `config.load_template(None)`)

```python
def test_timeline_items_are_not_soft_trim_inputs():
    fx = handedit.merge(None, [(1.0, 2.0)], [(5.0, 6.0)], [])
    fx["items"].append({"id": "n", "kind": "cut", "src": [8.0, 9.0], "text": "", "new_text": None, "label": ""})
    assert notefix.cuts(fx) == [(8.0, 9.0)] and notefix.restores(fx) == []

def test_hand_edits_survive_a_replanned_trim(tmp_path, monkeypatch):
    # two different trim plans (as after a retakes re-run) -> both EDLs end with the hand edits
    job = _job(tmp_path, monkeypatch, fixes=handedit.merge(None, [(3.0, 4.0)], [(9.0, 10.0)], []))
    for keep in ([[0.0, 9.0]], [[0.5, 8.7]]):
        e = pipeline._build_edl(job, META, TPL, {"keep": keep, "duration_kept": 0})
        src = [s["src"] for s in e["segments"] if s["role"] == "main"]
        assert _covers(src, 3.0, 4.0) is False and _covers(src, 9.0, 10.0) is True

def test_review_is_skipped_once_after_a_timeline_save(tmp_path, monkeypatch):
    job = _job(tmp_path, monkeypatch)
    job.write("skip_review.json", {"by": "timeline"})
    job.write("silences.json", {"keep": [[0.0, 9.0]], "duration_kept": 9.0})
    before = job.read("silences.json")
    assert pipeline.step_review(job)["status"] == "skipped"
    assert not job.has("skip_review.json") and job.read("silences.json") == before
```

(`_covers(src, s, e)`: any segment fully contains `[s, e]`; `META`/`TPL` built in the test from the job's `job.json` and the default template, zoom disabled so segments are not split.)

- [ ] **Step 2: Run to verify they fail**

Run: `cd engine; uv run pytest tests/test_handedit_pipeline.py -q`
Expected: FAIL (timeline cut still in `notefix.cuts`; `_build_edl` ignores hand edits; review runs).

- [ ] **Step 3: Implement the changes listed under Produces.** The skip check is the first thing in `step_review` (before `silences.base.json` handling).

- [ ] **Step 4: Run all engine tests and ruff**

Run: `cd engine; uv run pytest -q; uv run ruff check autoeditaff tests`
Expected: all pass (150 existing + new), ruff clean.

- [ ] **Step 5: Commit**

```bash
git add engine/autoeditaff/notefix.py engine/autoeditaff/pipeline.py engine/tests/test_handedit_pipeline.py
git commit -m "pipeline: timeline hand edits applied last whenever an EDL is built; one-shot review skip after a timeline save"
```

---

### Task 3: Engine CLI: `timeline-data`, `timeline-save`, `timeline-reset`, `preview`

**Files:**
- Modify: `engine/autoeditaff/handedit.py` (add `timeline_data`)
- Modify: `engine/autoeditaff/media.py` (add `preview_command`)
- Modify: `engine/autoeditaff/cli.py` (four subcommands, dispatch next to `note-fixes`)
- Test: `engine/tests/test_handedit.py` (data), `engine/tests/test_preview.py`

**Interfaces:**
- Consumes: Task 1, Task 2; `notefix.timeline`, `notefix.hook_info`, `notefix.caption_transcript`, `wording.apply`, `media.audio_levels`, `media.sdr_prefix`, `media.run_ffmpeg`.
- Produces:
  - `handedit.timeline_data(info: dict, transcript: dict, edl: dict, fixes: dict | None, wording_plan: dict | None, levels: list[float] | None, source_exists: bool) -> dict` returning exactly:
    `{"duration": float, "fps": float, "has_audio": bool, "source_missing": bool, "hop": 0.05, "levels": [float, ...] (1 decimal, [] without audio), "words": [{"i": int, "w": str, "s": float, "e": float, "kept": bool}], "keep": [[s, e], ...] (main segments' src, merged), "hook": {"src": [s, e], "text": str} | null, "hook_off": bool, "edits": [timeline items]}`. Words are the caption words (wording plan, then caption fixes).
  - `media.preview_command(src: Path, info: dict, crop: dict, out: Path, short: int = 540) -> list[str]` — ffmpeg args: `-y -hide_banner -v error -i src -vf "{sdr_prefix}crop=w:h:x:y,scale={short}:-2,fps={info['fps']}" -c:v h264_nvenc -preset p4 -cq 28 -g {max(1, round(fps / 2))} -c:a aac -b:a 96k -movflags +faststart out`.
  - CLI (all print one JSON object to stdout, logs to stderr):
    - `timeline-data --job ID` → `timeline_data(...)`; `source_exists` = `Path(probe["path"]).exists()`.
    - `timeline-save --job ID --keep-file PATH [--hook-off]` → reads `{"keep": [[s, e], ...]}`, `diff` against the current EDL main keep, `merge` into `fixes.json`; prints `{"changed": bool, "hook_changed": bool, "edits": [...]}`. Writes nothing when unchanged.
    - `timeline-reset --job ID` → `reset`; prints `{"changed": bool, "hook_changed": bool}`.
    - `preview --job ID` → runs `preview_command` with `edl.json`'s `base_crop` into `preview.part.mp4`, renames to `preview.mp4`, writes `preview.json` `{"source": path, "mtime": float, "size": int}`; prints that dict.

- [ ] **Step 1: Write the failing tests**

```python
def test_timeline_data_shape_and_caption_words():
    d = handedit.timeline_data(INFO, TR, EDL, None, {"key": wording.key(TR), "fixes": [FIX_OCARIN]}, [-40.0, -12.3], True)
    assert set(d) == {"duration", "fps", "has_audio", "source_missing", "hop", "levels", "words", "keep", "hook", "hook_off", "edits"}
    assert any(w["w"] == "Octarine" for w in d["words"]) and d["levels"] == [-40.0, -12.3]

def test_timeline_data_without_audio_or_source():
    d = handedit.timeline_data({**INFO, "has_audio": False}, TR, EDL, None, None, None, False)
    assert d["levels"] == [] and d["source_missing"] is True and d["has_audio"] is False

def test_preview_command_crops_and_keeps_fps(tmp_path):
    cmd = " ".join(media.preview_command(Path("a.MOV"), {"fps": 30.0, "hdr": False}, {"x": 0, "y": 10, "w": 1080, "h": 1920}, tmp_path / "p.mp4"))
    assert "crop=1080:1920:0:10,scale=540:-2,fps=30.0" in cmd and "h264_nvenc" in cmd and "-g 15" in cmd

def test_preview_command_tonemaps_hdr(tmp_path):
    cmd = " ".join(media.preview_command(Path("a.MOV"), {"fps": 30.0, "hdr": True}, {"x": 0, "y": 0, "w": 1080, "h": 1920}, tmp_path / "p.mp4"))
    assert "tonemap=hable" in cmd
```

(`INFO`, `TR`, `EDL`, `FIX_OCARIN` are small literals in the test file: a 3-word transcript containing "Ocarin", an EDL with one main segment.)

- [ ] **Step 2: Run to verify they fail**

Run: `cd engine; uv run pytest tests/test_handedit.py tests/test_preview.py -q`
Expected: FAIL (`timeline_data` / `preview_command` not defined).

- [ ] **Step 3: Implement `timeline_data`, `preview_command` and the four CLI subcommands.**

- [ ] **Step 4: Run tests, ruff, and a read-only CLI check on a real job**

Run: `cd engine; uv run pytest -q; uv run ruff check autoeditaff tests`
Run: `uv run autoeditaff timeline-data --job 20261204-181037-img-6327 | uv run python -c "import json,sys; d=json.load(sys.stdin); print(len(d['words']), len(d['keep']), len(d['levels']), d['source_missing'])"`
Expected: tests pass; prints word / keep / level counts and `False`. (Job ids: `ls media/work | grep 6327`.) Do not run `timeline-save`, `timeline-reset` or `preview` on real jobs here.

- [ ] **Step 5: Commit**

```bash
git add engine/autoeditaff/handedit.py engine/autoeditaff/media.py engine/autoeditaff/cli.py engine/tests/test_handedit.py engine/tests/test_preview.py
git commit -m "cli: timeline-data, timeline-save, timeline-reset and a low-res 9:16 preview copy of the take"
```

---

### Task 4: Backend: preview maker and timeline endpoints

**Files:**
- Create: `backend/app/preview_maker.py`
- Modify: `backend/app/main.py` (new routes next to the fixes routes; `remove_fix` ~499)
- Test: `backend/tests/test_preview_maker.py`, `backend/tests/test_timeline_api.py`

**Interfaces:**
- Consumes: Task 3 CLI commands via `worker.run_engine_sync`; `_queue_job`, `_job_or_404`, `_in_media`, `worker.wake`.
- Produces:
  - `preview_maker.status(jid: str) -> {"state": "none"|"making"|"ready"|"failed"|"no_source", "error": str | None}` — `ready` iff `preview.mp4` and `preview.json` exist and `preview.json.mtime == source mtime`; `no_source` iff the job's `probe.json` path does not exist (checked before anything else).
  - `preview_maker.start(jid: str, run=worker.run_engine_sync) -> bool` — False when already making or `no_source`; else a daemon thread runs `["preview", "--job", jid]` (timeout 600) and records failure text.
  - Routes:
    - `GET /api/jobs/{jid}/timeline-data` → engine `timeline-data` JSON + `"preview": status` + `"busy": job status in ("queued", "running")`. 409 `"this job has no finished cut yet"` without `edl.json`.
    - `POST /api/jobs/{jid}/preview` → `start`, returns status.
    - `GET /api/jobs/{jid}/preview` → `FileResponse(preview.mp4, media_type="video/mp4")`; 404 unless `ready`.
    - `POST /api/jobs/{jid}/timeline` body `TimelineSave {keep: list[list[float]], hook_off: bool = False}` → 409 `"Wait for the current run to finish"` when queued/running; writes `timeline_target.json` in the work dir, runs `timeline-save --keep-file ... [--hook-off]`; when `changed`: write `skip_review.json`, `_queue_job(jid, "hook" if hook_changed else "edl")`, wake. Returns `{"changed": bool, "job": _job_public(...)}`.
    - `DELETE /api/jobs/{jid}/timeline` → same 409; `timeline-reset`; when changed: skip marker + queue as above.
    - `remove_fix`: when the removed item has `by == "timeline"`, write `skip_review.json` and queue from `edl` (from `hook` for a `hook_off` item) instead of `trim`.

- [ ] **Step 1: Write the failing tests**

```python
# test_preview_maker.py (monkeypatch config.work_dir / MEDIA_ROOT to tmp_path)
def test_status_no_source(tmp_path, monkeypatch): ...   # probe.json path missing -> "no_source", start() -> False
def test_status_ready_only_for_current_source(tmp_path, monkeypatch): ...  # preview.json mtime != source mtime -> "none"
def test_failed_run_is_reported(tmp_path, monkeypatch): ...  # run raises RuntimeError("boom") -> state "failed", error contains "boom"

# test_timeline_api.py (fastapi.testclient.TestClient(app) without `with`, so lifespan/worker do not start;
# monkeypatch db.get_job / db.update_job, worker.run_engine_sync, worker.wake, config work dir)
def test_save_is_refused_while_running(...):  # status "running" -> 409, engine not called
def test_unchanged_save_queues_nothing(...):  # engine returns {"changed": False} -> no update_job, no skip_review.json
def test_changed_save_skips_review_and_queues_from_edl(...):  # skip_review.json written, update_job(from_step="edl")
def test_preview_is_served_with_range(...):  # ready preview of 1000 bytes; GET with Range: bytes=0-99 -> 206, 100 bytes
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd backend; uv run pytest -q`
Expected: new tests FAIL (module / routes missing); `test_fixmerge.py` still passes.

- [ ] **Step 3: Implement `preview_maker.py` and the routes.** Follow `note_reader.py`'s thread pattern. Check `main.py` imports for how `work_dir` is referenced so the tests' monkeypatch hits the right name.

- [ ] **Step 4: Run tests and ruff**

Run: `cd backend; uv run pytest -q; uv run ruff check app tests`
Expected: all pass, ruff clean.

- [ ] **Step 5: Commit**

```bash
git add backend/app/preview_maker.py backend/app/main.py backend/tests/test_preview_maker.py backend/tests/test_timeline_api.py
git commit -m "api: timeline data, save / reset (review skipped, re-run from edl), preview copy made on demand and served with range"
```

---

### Task 5: Web timeline model (`timeline.ts`) and `npm test`

**Files:**
- Create: `web/src/lib/timeline.ts`, `web/src/lib/timeline.test.ts`
- Modify: `web/package.json` (`"test": "node --test src/lib/*.test.ts"`), `web/tsconfig.app.json` (exclude `src/**/*.test.ts` if `tsc -b` complains), `CLAUDE.md` (add `npm test` to the web commands line)

**Interfaces:**
- Produces (pure TS, no imports except types; `type Range = [number, number]`, all in source seconds):
  - `export interface TLWord { i: number; w: string; s: number; e: number; kept: boolean }`
  - `export interface TimelineData { duration: number; fps: number; has_audio: boolean; source_missing: boolean; hop: number; levels: number[]; words: TLWord[]; keep: Range[]; hook: { src: Range; text: string } | null; hook_off: boolean; edits: Edit[]; preview: { state: 'none'|'making'|'ready'|'failed'|'no_source'; error: string | null }; busy: boolean }`
  - `export interface Edit { id: string; kind: 'cut'|'restore'|'hook_off'; src: Range | null; text: string; label: string }`
  - `export const PAD = 0.08`, `export const MIN_SLIVER = 0.02`
  - `normalize(r: Range[], duration: number): Range[]`, `subtract(a, b)`, `union(a, b)`
  - `sameKeep(a: Range[], b: Range[]): boolean` — equal after normalize, edges within `MIN_SLIVER`.
  - `toOut(keep: Range[], t: number): number | null` — finished-video time of source time `t` (hook excluded), null inside a cut.
  - `outDuration(keep: Range[]): number`
  - `cutWords(keep, words, i0, i1, duration): Range[]` — removes `[prev.e + PAD (≤ first.s), next.s − PAD (≥ last.e)]`; no prev → from `first.s − PAD`; no next → to `duration`.
  - `restoreWords(keep, words, i0, i1, duration): Range[]` — adds `[first.s − PAD, last.e + PAD]`.
  - `dragEdge(keep, piece: number, side: 'start'|'end', t: number, duration): Range[]` — moves that edge; crossing into a neighbour merges; result normalized.
  - `pauseEdges(levels: number[], hop: number, db = -35): number[]` — times where the level crosses `db`.
  - `snap(t: number, targets: number[], tol: number): number` — nearest target within `tol`, else `t`.
  - `toFrame(t: number, fps: number): number` — round to whole frames.
  - `playStep(keep: Range[], t: number, inCutMode: boolean): { seek?: number; stop?: boolean; inCutMode: boolean }` — inside a cut and not `inCutMode` → seek to next keep start (stop if none); entering a kept range clears `inCutMode`; past the last keep end → stop.
  - `class History { constructor(initial: Range[]); push(k: Range[]): void; undo(): Range[] | null; redo(): Range[] | null; current(): Range[]; canUndo(): boolean; canRedo(): boolean }` (no parameter properties: `erasableSyntaxOnly`).

- [ ] **Step 1: Write the failing tests** (`import { test } from 'node:test'; import assert from 'node:assert/strict'; import * as T from './timeline.ts'`)

```ts
const W = [w(0, 'tubuh.', 9.0, 9.4), w(1, 'cara', 10.0, 10.3), w(2, 'minumnya', 10.4, 10.9), w(3, 'tinggal', 12.0, 12.3)]
test('cut words removes them and the pause up to the neighbours', () =>
  assert.deepEqual(T.cutWords([[0, 20]], W, 1, 2, 30), [[0, 9.48], [11.92, 20]]))
test('restore words puts them back with padding', () =>
  assert.deepEqual(T.restoreWords([[0, 9.5], [12, 20]], W, 1, 1, 30), [[0, 9.5], [9.92, 10.38], [12, 20]]))
test('drag edge into the neighbour merges', () =>
  assert.deepEqual(T.dragEdge([[0, 5], [6, 9]], 0, 'end', 6.5, 30), [[0, 9]]))
test('same keep after drag back is unchanged', () => {
  const k = T.dragEdge(T.dragEdge([[0, 5]], 0, 'end', 4.2, 30), 0, 'end', 5.004, 30)
  assert.ok(T.sameKeep(k, [[0, 5]]))
})
test('finished time skips cuts', () => {
  assert.equal(T.toOut([[0, 5], [8, 10]], 9), 6)
  assert.equal(T.toOut([[0, 5], [8, 10]], 6), null)
})
test('playback jumps over a cut, plays a cut it starts in, stops at the end', () => {
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 5.01, false), { seek: 8, inCutMode: false })
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 6, true), { inCutMode: true })
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 8.1, true), { inCutMode: false })
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 10.01, false), { stop: true, inCutMode: false })
})
test('undo and redo', () => {
  const h = new T.History([[0, 5]]); h.push([[0, 4]])
  assert.deepEqual(h.undo(), [[0, 5]]); assert.deepEqual(h.redo(), [[0, 4]]); assert.equal(h.canRedo(), false)
})
test('frames and snapping', () => {
  assert.equal(T.toFrame(1.017, 30), 1.0333333333333334)
  assert.equal(T.snap(5.03, [5.0, 6.0], 0.05), 5.0)
})
```

(`w(i, text, s, e)` builds a kept `TLWord`. Floats: compare with a 1e-9 helper if `deepEqual` trips on rounding; results are rounded to 3 decimals by `normalize`.)

- [ ] **Step 2: Run to verify they fail**

Run: `cd web; npm test`
Expected: FAIL (cannot find `./timeline.ts` exports).

- [ ] **Step 3: Implement `timeline.ts`; add the `test` script; update `CLAUDE.md` web line to `npm install; npm run dev; npm test`.**

- [ ] **Step 4: Run tests, build, lint**

Run: `cd web; npm test; npm run build; npm run lint`
Expected: tests pass; build and lint clean.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/timeline.ts web/src/lib/timeline.test.ts web/package.json web/tsconfig.app.json CLAUDE.md
git commit -m "web: timeline model (cut / put back words, drag edges, playback skipping, undo) with node tests"
```

---

### Task 6: Web editor UI in the Redo tab

**Files:**
- Create: `web/src/components/timeline/TimelineEditor.tsx` (data, state, toolbar, save/discard/reset, changes list, unsaved guard)
- Create: `web/src/components/timeline/TimelineTrack.tsx` (axis, clip lane, level lane, word lane, playhead, selection, edge drag, zoom)
- Create: `web/src/components/timeline/usePreviewPlayer.ts` (video element control with `playStep`)
- Modify: `web/src/components/RedoNote.tsx` (two choices: "Describe what's wrong" (today's note) and "Fix on the timeline")
- Modify: `web/src/pages/JobDetail.tsx` (tab switch / page leave asks when the timeline has unsaved edits)

**Interfaces:**
- Consumes: Task 4 routes, Task 5 model (`TimelineData`, `cutWords`, `restoreWords`, `dragEdge`, `toOut`, `playStep`, `History`, `sameKeep`, `pauseEdges`, `snap`, `toFrame`).
- Produces: `export function TimelineEditor({ job, onDirtyChange }: { job: Job; onDirtyChange: (dirty: boolean) => void })`.
- Behaviour fixed by the spec (implement exactly):
  - Opening: `GET timeline-data`; if `preview.state` is `none`/`failed` → `POST preview` and poll `timeline-data` every 1.5 s while `making` ("Making a preview of the take…"). `no_source` → "Original take not found", timeline view-only (no edits, no Save).
  - Lanes on the source axis: clips (kept solid / cut faded), loudness (hidden when `!has_audio`), words (cut words greyed + struck through), playhead; axis labels in finished-video time (`toOut`). Horizontal zoom slider + scroll.
  - Hook block before the track with "Remove hook" (sets `hook_off` for the next save; toggle back before saving).
  - Words: click selects, shift-click / drag selects a range; Delete or "Cut" on kept words → `cutWords`; "Put back" on cut words → `restoreWords`.
  - Edges: drag a kept clip's start/end → `dragEdge`; snaps to word edges + `pauseEdges` (tolerance 8 px in time units); Alt held → no snapping; always `toFrame`.
  - Space play/pause through `usePreviewPlayer` (`requestVideoFrameCallback` when available, else `requestAnimationFrame`); clicking the timeline seeks; starting inside a cut plays it (`inCutMode`). The current word shows under the video.
  - Undo/Redo buttons + Ctrl+Z / Ctrl+Shift+Z; every edit pushes to `History`.
  - "Your changes": saved timeline items from `edits` (each with a remove button → `DELETE /api/jobs/{id}/fixes/{fid}`), plus a line "Unsaved changes" when `!sameKeep(current, data.keep) || hookOff !== data.hook_off`.
  - "Save & render" → `POST timeline {keep, hook_off}`; disabled with "Wait for the current run to finish" when `busy` or the job is queued/running; on `changed: false` toast "Nothing changed". "Discard" → back to `data.keep`. "Reset to automatic cut" (only when `edits.length`) → confirm, then `DELETE timeline`.
  - Unsaved guard: `onDirtyChange` drives a `beforeunload` handler and a `confirm("Discard unsaved timeline changes?")` on tab switch in `JobDetail` and on switching back to "Describe what's wrong".
  - Desktop-first layout; touch drag works through pointer events; no phone-specific layout.

- [ ] **Step 1: Build the components and the Redo tab switch.**

- [ ] **Step 2: Build and lint**

Run: `cd web; npm test; npm run build; npm run lint`
Expected: clean.

- [ ] **Step 3: Verify in the built-in browser on a real job, without saving**

Run the dashboard (already running on :8000 serves `web/dist`; rebuild with `npm run build`). Open `http://localhost:8000/jobs/<6327 job id>?tab=redo`, choose "Fix on the timeline". Check with `read_page`/`find` and at most one small screenshot:
- preview copy gets made (state goes making → ready) and the video plays; `curl -s -o NUL -w "%{http_code}" -H "Range: bytes=0-99" localhost:8000/api/jobs/<id>/preview` prints `206`;
- cutting a word greys it and playback skips it; Undo restores; dragging an edge moves it; Discard clears "Unsaved changes";
- switching tabs with unsaved edits asks first;
- open a job whose take is missing (IMG_6169) → "Original take not found", view-only.
Do NOT press Save & render or Reset on a real job: ask the user, or let them do the first save themselves.

- [ ] **Step 4: Commit**

```bash
git add web/src/components/timeline web/src/components/RedoNote.tsx web/src/pages/JobDetail.tsx
git commit -m "web: Fix on the timeline in the Redo tab (word cuts, edge drags, instant preview, save renders exactly that)"
```
