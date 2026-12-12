"""In-process job runner: up to `parallel_jobs()` engine subprocesses at once (dashboard
setting, 1-3, default 2), oldest first. The engine makes the edits take turns for the
GPU-heavy model steps (engine gpu.turn), so the rest of each edit overlaps.

Jobs live in SQLite; the engine CLI does the work and writes JSON in the job work dir.
Progress comes from the engine's `[step] ...` log lines on stderr.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import threading
import time
import traceback
from pathlib import Path
from typing import Any

from . import accounts, db, notify
from . import products as prod
from . import templates as tpl
from .config import REPO_ROOT, engine_cmd, work_dir


def _engine_steps() -> list[str]:
    """Read STEPS from the engine source, so new engine steps need no backend change."""
    import ast

    src = (REPO_ROOT / "engine" / "autoeditaff" / "pipeline.py").read_text(encoding="utf-8")
    for node in ast.parse(src).body:
        if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", None) == "STEPS":
            return list(ast.literal_eval(node.value))
    return ["probe", "transcribe", "trim", "detect", "hook", "edl", "captions", "render",
            "thumbnails"]


STEPS = _engine_steps()
STEP_RE = re.compile(r"^\[(\w+)\] (\.\.\.|done in .*|exists, skipped)")

_wake = threading.Event()
_procs: dict[str, subprocess.Popen[str]] = {}  # job id -> its engine process
_active: dict[str, threading.Thread] = {}      # job id -> the thread running it
_active_lock = threading.Lock()
_cancel: set[str] = set()
MAX_PARALLEL = 3


def wake() -> None:
    _wake.set()


SKIP_REVIEW = "skip_review.json"  # engine pipeline.SKIP_REVIEW: skip the cut review once


def set_skip_review(jid: str, skip: bool) -> None:
    """Write the one-shot "skip the cut review" marker for the queued run, or remove a stale
    one (a timeline save whose run never reached the review must not skip a later review)."""
    p = work_dir() / jid / SKIP_REVIEW
    if skip:
        p.write_text(json.dumps({"by": "timeline"}), encoding="utf-8")
    else:
        p.unlink(missing_ok=True)


def _env() -> dict[str, str]:
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUNBUFFERED"] = "1"
    env.pop("VIRTUAL_ENV", None)  # don't leak the backend venv into `uv run`
    return env


def _popen(args: list[str], stdout_file: Path) -> subprocess.Popen[str]:
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    return subprocess.Popen(
        [*engine_cmd(), *args], cwd=REPO_ROOT / "engine", env=_env(), text=True,
        encoding="utf-8", errors="replace", stdout=stdout_file.open("w", encoding="utf-8"),
        stderr=subprocess.PIPE, creationflags=flags)


_crops_running: set[str] = set()
_crops_lock = threading.Lock()


def save_crops_soon(jid: str) -> None:
    """Keep crops of a confirmed take as reference photos, off the request thread."""
    with _crops_lock:
        if jid in _crops_running:
            return
        _crops_running.add(jid)

    def go() -> None:
        try:
            run_engine_sync(["save-crops", "--job", jid], timeout=180)
        except Exception as e:  # noqa: BLE001 - a missed crop never breaks the caller
            print(f"[save-crops] {jid}: {e!r}")
        finally:
            with _crops_lock:
                _crops_running.discard(jid)

    threading.Thread(target=go, daemon=True).start()


def run_engine_sync(args: list[str], timeout: float = 180) -> Any:
    """Short engine calls (add product). Returns parsed stdout JSON."""
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    r = subprocess.run([*engine_cmd(), *args], cwd=REPO_ROOT / "engine", env=_env(), text=True,
                       encoding="utf-8", errors="replace", capture_output=True, timeout=timeout,
                       creationflags=flags)
    if r.returncode != 0:
        tail = "\n".join(r.stderr.strip().splitlines()[-6:])
        raise RuntimeError(tail or f"engine exited {r.returncode}")
    return json.loads(r.stdout)


def kill(job_id: str) -> bool:
    _cancel.add(job_id)
    p = _procs.get(job_id)
    if p and p.poll() is None:
        if os.name == "nt":  # kill ffmpeg children too
            subprocess.run(["taskkill", "/PID", str(p.pid), "/T", "/F"], capture_output=True)
        else:
            p.kill()
        return True
    return False


LOG_STEP_RE = re.compile(r"^\[(\w+)\] (\.\.\.|done in ([\d.]+)s|exists, skipped|(.*))$")


def parse_log(text: str) -> list[dict[str, Any]]:
    """Step timeline from dashboard.log: [{step, status, sec}] in run order.

    status: done | skipped | running (started, no "done" line yet). Other lines
    tagged with the step are kept as notes.
    """
    steps: dict[str, dict[str, Any]] = {}
    for line in text.splitlines():
        m = LOG_STEP_RE.match(line.strip())
        if not m:
            continue
        step, what, sec = m.group(1), m.group(2), m.group(3)
        if step not in STEPS:  # e.g. "[transformers] ..." from a library, not a step
            continue
        if what == "...":
            steps[step] = {"step": step, "status": "running", "sec": None}
        elif sec is not None:
            steps[step] = {"step": step, "status": "done", "sec": float(sec)}
        elif what == "exists, skipped":
            steps[step] = {"step": step, "status": "skipped", "sec": None}
        else:
            steps.setdefault(step, {"step": step, "status": "running", "sec": None})
            steps[step].setdefault("notes", []).append(what)
    return list(steps.values())


def _stream(job_id: str, proc: subprocess.Popen[str], log: Path) -> list[str]:
    done: set[str] = set()
    tail: list[str] = []
    with log.open("a", encoding="utf-8") as lf:
        assert proc.stderr
        for line in proc.stderr:
            line = line.rstrip()
            lf.write(line + "\n")
            lf.flush()
            tail = (tail + [line])[-25:]
            m = STEP_RE.match(line)
            if not m:
                continue
            step, what = m.group(1), m.group(2)
            if what != "...":
                done.add(step)
            n = len(done & set(STEPS))
            db.update_job(job_id, step=step if what == "..." else None,
                          progress=round(n / len(STEPS), 3))
    proc.wait()
    return tail


def _patch_job_json(jdir: Path, template: Path, bgm: Path | None) -> None:
    p = jdir / "job.json"
    meta = json.loads(p.read_text(encoding="utf-8"))
    meta["template"] = str(template)
    meta["bgm"] = str(bgm) if bgm else None
    p.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")


def run_job(job: dict[str, Any]) -> None:
    jid = job["id"]
    jdir = work_dir() / jid
    template, bgm = tpl.write_job_template(jdir, job["template"])
    if (jdir / "job.json").exists():
        _patch_job_json(jdir, template, bgm)
        args = ["run", "--job", jid]
        if job.get("from_step"):
            args += ["--from", job["from_step"]]
    else:
        product = job["product_id"] or job["product_name"]
        args = ["run", job["video"], "--product", product, "--template", str(template),
                "--job-id", jid]
        if bgm:
            args += ["--bgm", str(bgm)]
    db.update_job(jid, status="running", progress=0, step="probe", error=None)
    log = jdir / "dashboard.log"
    log.write_text(f"$ autoeditaff {' '.join(args)}\n", encoding="utf-8")
    proc = _popen(args, jdir / "dashboard.out.json")
    _procs[jid] = proc
    try:
        tail = _stream(jid, proc, log)
    finally:
        _procs.pop(jid, None)
        set_skip_review(jid, False)  # the review consumed it, or this run never reached it
    if jid in _cancel:
        _cancel.discard(jid)
        db.update_job(jid, status="canceled", step=None)
        return
    if proc.returncode != 0:
        err = "\n".join(t for t in tail if t.strip())[-1500:]
        db.update_job(jid, status="failed", step=None, error=err or f"exit {proc.returncode}")
        notify.job_finished(db.get_job(jid))
        return
    sync_from_summary(jid, status="done")
    done = db.get_job(jid) or {}
    if (done.get("match_info") or {}).get("confirmed"):
        save_crops_soon(jid)
    notify.job_finished(db.get_job(jid))


def sync_from_summary(jid: str, status: str | None = None) -> None:
    s = work_dir() / jid / "summary.json"
    f: dict[str, Any] = {"step": None, "from_step": None}
    if s.exists():
        summ = json.loads(s.read_text(encoding="utf-8"))
        f["output"] = summ.get("output")
        f["thumbnails"] = summ.get("thumbnails") or []
        chosen = (db.get_job(jid) or {}).get("chosen_thumb")
        if chosen is not None and chosen >= len(f["thumbnails"]):
            f["chosen_thumb"] = None  # an extra cover a re-render dropped: back to the first
    if status:
        f["status"] = status
        f["progress"] = 1.0 if status == "done" else 0
    db.update_job(jid, **f)


def forget_product_search(jid: str) -> None:
    """Drop what was picked for the job's old product: the product search (products.json)
    and an unedited cover, so both are made again for the current product."""
    d = work_dir() / jid
    cov = d / "cover.json"
    if cov.exists() and not json.loads(cov.read_text(encoding="utf-8")).get("edited"):
        cov.unlink()
    (d / "products.json").unlink(missing_ok=True)


def queue_job(jid: str, from_step: str | None, template: str | None = None,
              skip_review: bool = False) -> None:
    """Queue a job from `from_step`; a job without a work dir falls back to a full run.

    `skip_review`: this run rebuilds a cut the user already saw on the timeline, so the cut
    review is skipped once. Any other run removes a marker a run before it left behind."""
    if (work_dir() / jid).is_dir():
        set_skip_review(jid, skip_review)
    f: dict[str, Any] = {"status": "queued", "from_step": from_step, "error": None,
                         "progress": 0}
    if template:
        f["template"] = template
    if not (work_dir() / jid / "job.json").exists():
        f["from_step"] = None
    if f["from_step"] != "cover":  # the video itself changes: review it again
        f["ready"] = None
    db.update_job(jid, **f)


def redo_product_search(jid: str) -> None:
    """Redo a job for its current product: forget the old search, queue from captions."""
    forget_product_search(jid)
    queue_job(jid, "captions" if (work_dir() / jid / "edl.json").exists() else None)
    wake()


def set_meta_product(jid: str, pid: str, name: str, ref_photo: str | None) -> None:
    """Write a job's product into its job.json (when the job already has one)."""
    meta_path = work_dir() / jid / "job.json"
    if meta_path.exists():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        meta.update(product=name, product_id=pid, ref_photo=ref_photo)
        meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")


def _transcribe_only(j: dict[str, Any]) -> bool:
    """Probe + transcribe a job (status running, step transcribe). False when it failed or
    was canceled; both are already recorded on the job."""
    jid = j["id"]
    jdir = work_dir() / jid
    jdir.mkdir(parents=True, exist_ok=True)
    template, bgm = tpl.write_job_template(jdir, j["template"])
    args = ["run", j["video"], "--product", "produk", "--template", str(template),
            "--job-id", jid, "--steps", "probe,transcribe"]
    if bgm:
        args += ["--bgm", str(bgm)]
    db.update_job(jid, status="running", step="transcribe", progress=0, error=None)
    log = jdir / "dashboard.log"
    log.write_text(f"$ autoeditaff {' '.join(args)}\n", encoding="utf-8")
    proc = _popen(args, jdir / "dashboard.out.json")
    _procs[jid] = proc
    try:
        tail = _stream(jid, proc, log)
    finally:
        _procs.pop(jid, None)
    if jid in _cancel:
        _cancel.discard(jid)
        db.update_job(jid, status="canceled", step=None)
        return False
    if proc.returncode != 0:
        err = "\n".join(t for t in tail if t.strip())[-1500:]
        db.update_job(jid, status="failed", step=None, error=err or f"exit {proc.returncode}")
        notify.job_finished(db.get_job(jid))
        return False
    return True


def run_match(jobs: list[dict[str, Any]]) -> None:
    """Assign products to jobs created with several candidate products: transcribe, then
    the engine's matcher (transcript pick + vision pick, Claude when they disagree)."""
    alive: dict[str, bool] = {}
    for j in jobs:
        # a product deleted since the batch was made would fail the engine's match
        for pid in j["candidates"]:
            if pid not in alive:
                alive[pid] = prod.get(pid) is not None
        cands = [p for p in j["candidates"] if alive[p]]
        jid = j["id"]
        if not cands:  # empty library: nothing to match against
            _needs_product(j, None)
            continue
        try:
            transcribed = _transcribe_only(j)
        except Exception as e:  # noqa: BLE001 - template write or process start failed
            db.update_job(jid, status="failed", step=None, error=f"match: {e}"[:1500])
            notify.job_finished(db.get_job(jid))
            continue
        if not transcribed:
            continue
        db.update_job(jid, status="running", step="match", progress=0)
        try:
            m = run_engine_sync(["match", "--job", jid, "--products", *cands], timeout=900)
            if not isinstance(m, dict):
                raise RuntimeError(f"unexpected engine output: {str(m)[:200]}")
        except Exception as e:  # noqa: BLE001
            if jid in _cancel:  # killed by Cancel: not a failure
                _cancel.discard(jid)
                db.update_job(jid, status="canceled", step=None)
                continue
            db.update_job(jid, status="failed", step=None, error=f"match: {e}"[:1500])
            notify.job_finished(db.get_job(jid))
            continue
        if jid in _cancel:
            _cancel.discard(jid)
            db.update_job(jid, status="canceled", step=None)
            continue
        if not m.get("product"):
            _needs_product(j, m)
            continue
        p = prod.get(m["product"])
        name = p["name"] if p else m.get("name")
        set_meta_product(jid, m["product"], name, (p or {}).get("ref_photo"))
        db.update_job(jid, status="queued", step=None, product_id=m["product"],
                      product_name=name, match_info=m)


def _needs_product(j: dict[str, Any], m: dict[str, Any] | None) -> None:
    """The video's product is not in the library (or the matcher was not sure): guess the
    product from what is said and stop at "needs_product" until the owner picks it."""
    jid = j["id"]
    jdir = work_dir() / jid
    guess: dict[str, Any] = {}
    try:
        if not (jdir / "transcript.json").exists() and not _transcribe_only(j):
            return
        db.update_job(jid, status="running", step="guess")
        guess = run_engine_sync(["guess-product", "--job", jid], timeout=300)
    except Exception:  # noqa: BLE001 - still ask for the link
        traceback.print_exc()
    info = {**(m or {}), "guess": guess}
    if (m or {}).get("decided_by") == "ask":  # likely in the library, AI guesses offered
        err = ("Not sure which product this is. Pick one of the AI guesses or paste its "
               "Shopee link.")
    else:
        err = "Product not found in your library. Paste its Shopee link."
    db.update_job(jid, status="needs_product", step=None, progress=0, match_info=info,
                  error=err)
    notify.job_finished(db.get_job(jid))


def parallel_jobs() -> int:
    """How many edits run at once (Settings page), 1..MAX_PARALLEL, default 2. Measured on
    the owner's PC with Claude answering the AI questions: 2 takes in 116 s at once vs
    151 s one after the other. With the local LLM (Ollama) answering, 2 at once were slower
    (it fights the other edit for the GPU): pick 1 when `ai.provider` is local."""
    try:
        n = int(db.get_setting("parallel_jobs", 2))
    except (TypeError, ValueError):
        n = 2
    return max(1, min(MAX_PARALLEL, n))


def _run_one(j: dict[str, Any]) -> None:
    try:
        # A job that still needs its product is matched when its turn comes (then queued
        # again and edited right after), so the rest of a batch stays "queued" instead of
        # all showing "matching" at once.
        if not j["product_id"] and j.get("candidates") is not None:
            run_match([j])
        else:
            run_job(j)
    except Exception:  # noqa: BLE001 - keep the worker alive
        traceback.print_exc()
    finally:
        with _active_lock:
            _active.pop(j["id"], None)
        _wake.set()


def queue_order(jobs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Which queued jobs start first: quick re-runs (a review fix or timeline redo, from the
    hook on: about a minute) before full edits, so a reviewer isn't kept waiting behind a
    batch; otherwise oldest first, as given."""
    quick = set(STEPS[STEPS.index("hook"):]) if "hook" in STEPS else set()
    return sorted(jobs, key=lambda j: j.get("from_step") not in quick)


def dispatch() -> list[str]:
    """Start queued jobs (queue_order) while fewer than parallel_jobs() run; their ids."""
    started: list[str] = []
    with _active_lock:
        free = parallel_jobs() - len(_active)
        for j in queue_order(db.queued_jobs()) if free > 0 else []:
            if len(started) >= free:
                break
            if j["id"] in _active:  # already taken (a match puts its job back to queued)
                continue
            t = threading.Thread(target=_run_one, args=(j,), name=f"job-{j['id']}",
                                 daemon=True)
            _active[j["id"]] = t
            started.append(j["id"])
            t.start()
    return started


def _loop() -> None:
    while True:
        _wake.wait(timeout=3)
        _wake.clear()
        try:
            dispatch()
        except Exception:  # noqa: BLE001 - keep the worker alive
            traceback.print_exc()
            time.sleep(2)


def start() -> None:
    # A backend restart mid-job: queue it again (finished steps are skipped).
    for j in db.list_jobs(1000):
        if j["status"] == "running":
            db.update_job(j["id"], status="queued", step=None)
    threading.Thread(target=_loop, name="job-worker", daemon=True).start()
    _wake.set()


def remap_job_files() -> int:
    """Old job.json files name their product by the Shopee item id it was keyed by; give them
    the id of the product holding that link, as the database has, so the engine and the
    dashboard agree on a job's product (also after a link moves). Idempotent."""
    n = 0
    for jf in sorted(work_dir().glob("*/job.json")):
        try:
            meta = json.loads(jf.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        pid = meta.get("product_id") if isinstance(meta, dict) else None
        if not pid or not str(pid).isdigit():
            continue
        p = prod.get(str(pid))
        if p and p["id"] != pid:
            meta["product_id"] = p["id"]
            jf.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
            n += 1
    return n


def import_existing() -> int:
    """Add CLI-made jobs from the work dir so they show up in the dashboard."""
    n = 0
    for d in sorted(work_dir().iterdir()):
        jf = d / "job.json"
        if not d.is_dir() or not jf.exists() or db.get_job(d.name):
            continue
        meta = json.loads(jf.read_text(encoding="utf-8"))
        p = prod.find_by_name(meta.get("product") or "")
        done = (d / "summary.json").exists() and (d / "render.json").exists()
        created = time.mktime(time.strptime(meta["created"], "%Y-%m-%dT%H:%M:%S")) \
            if meta.get("created") else d.stat().st_mtime
        db.insert_job(id=d.name, video=meta["video"], product_id=p["id"] if p else None,
                      product_name=meta.get("product"), template="default",
                      status="done" if done else "failed", progress=1.0 if done else 0,
                      error=None if done else "incomplete (made by the CLI)", created=created,
                      account_id=accounts.account_for_path(meta["video"]))
        sync_from_summary(d.name)
        n += 1
    return n
