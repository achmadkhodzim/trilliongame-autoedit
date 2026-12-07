"""Post captions for finished edits. The engine's `social` step writes `social.json` in the
job work dir; this runs it one job at a time on its own thread (never through the job
worker, so an edit's row is never touched), sweeps recent edits that miss captions every
minute, and logs the text people copy."""

from __future__ import annotations

import ast
import json
import threading
import time
from collections.abc import Callable
from typing import Any

from . import db, posts, worker
from .config import REPO_ROOT, media_root, work_dir

PLATFORMS = ("tiktok", "shopee")
SWEEP_SEC = 60
SWEEP_MAX = 6
WINDOW_DAYS = 30
# the engine makes up to two Claude calls (caption, shorten) of social.timeout (120 s) each;
# stay well above 2x so the engine always gets to write social.json before it is killed
RUN_TIMEOUT = 360

_wake = threading.Event()
_lock = threading.Lock()
_pending: dict[str, str] = {}  # job id -> "queued" | "running"
_started = False


def prompt_version() -> int:
    """SOCIAL_PROMPT_VERSION from the engine source, so a prompt change needs no backend edit."""
    src = (REPO_ROOT / "engine" / "autoeditaff" / "social.py").read_text(encoding="utf-8")
    for node in ast.parse(src).body:
        if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", None) \
                == "SOCIAL_PROMPT_VERSION":
            return int(ast.literal_eval(node.value))
    return 1


def read(jid: str) -> dict[str, Any]:
    try:
        d = json.loads((work_dir() / jid / "social.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return d if isinstance(d, dict) else {}


def view(jid: str) -> dict[str, Any]:
    d = read(jid)
    plats = d.get("platforms")
    return {"platforms": plats if isinstance(plats, dict) else {},
            "model": d.get("model"), "mode": d.get("mode"), "pending": jid in _pending}


def request(jid: str, mode: str | None, platforms: list[str] | None) -> None:
    """Ask for captions: write the engine's request file, queue the job, wake the runner."""
    d = work_dir() / jid
    d.mkdir(parents=True, exist_ok=True)
    (d / "social_request.json").write_text(
        json.dumps({"mode": mode, "platforms": platforms}), encoding="utf-8")
    _enqueue(jid)


def _enqueue(jid: str) -> None:
    """Queue a job; a job that is running now gets one more run when it finishes (its
    engine run may already have read the older request)."""
    with _lock:
        if _pending.get(jid) == "running":
            _pending[jid] = "rerun"
        else:
            _pending.setdefault(jid, "queued")
    _wake.set()


def due(jobs: list[dict[str, Any]], posts_of: Callable[[str], dict[str, Any]],
        version_of: Callable[[str], int | None], current: int,
        now: float) -> list[tuple[str, list[str]]]:
    """The sweep's picks: finished edits of the last WINDOW_DAYS with a platform that has no
    upload report and captions that are missing or from an older prompt."""
    out: list[tuple[str, list[str]]] = []
    for j in jobs:
        if j.get("status") != "done":
            continue
        done_at = j.get("finished") or j.get("updated") or 0
        if now - done_at > WINDOW_DAYS * 86400:
            continue
        reported = posts_of(j["id"])
        missing = [p for p in PLATFORMS if p not in reported]
        if not missing:
            continue
        v = version_of(j["id"])
        if v is not None and v >= current:
            continue
        out.append((j["id"], missing))
        if len(out) >= SWEEP_MAX:
            break
    return out


def _engine(args: list[str]) -> Any:
    return worker.run_engine_sync(args, RUN_TIMEOUT)


def run_one(jid: str, run: Callable[[list[str]], Any] = _engine) -> None:
    """Run the forced social step for one finished edit; errors are swallowed (the next
    sweep retries). Skips an edit that is queued or running."""
    try:
        j = db.get_job(jid)
        if not j or j["status"] in ("queued", "running"):
            return
        with _lock:
            _pending[jid] = "running"
        try:
            run(["step", "social", "--job", jid])
        except Exception as e:  # noqa: BLE001
            print(f"[social] {jid}: {e}", flush=True)
    finally:
        with _lock:
            if _pending.get(jid) == "rerun":
                _pending[jid] = "queued"
            else:
                _pending.pop(jid, None)


def log_copy(job: dict[str, Any], user: dict[str, Any], platform: str,
             text: str) -> dict[str, Any]:
    d = read(job["id"])
    cur = (d.get("platforms") or {}).get(platform) or {}
    line = {"t": time.time(), "user": user.get("id"), "username": user.get("username"),
            "job": job["id"], "video_id": job.get("video_id"),
            "product": job.get("product_name"), "platform": platform,
            "source": cur.get("source"), "model": d.get("model"),
            "prompt_version": d.get("prompt_version"), "text": text,
            "edited": text.strip() != str(cur.get("text") or "").strip()}
    p = media_root() / "logs" / "social_copies.jsonl"
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("a", encoding="utf-8") as f:
        f.write(json.dumps(line, ensure_ascii=False) + "\n")
    return line


def _sweep() -> None:
    cur = prompt_version()
    for jid, plats in due(db.list_jobs(500), posts.get_posts,
                          lambda i: read(i).get("prompt_version"), cur, time.time()):
        if jid in _pending:
            continue
        if (work_dir() / jid / "social_request.json").exists():
            _enqueue(jid)  # keep the waiting request (it may ask for AI)
        else:
            request(jid, None, plats)


def _next() -> str | None:
    with _lock:
        for jid, st in _pending.items():
            if st == "queued":
                return jid
    return None


def _loop() -> None:
    while True:
        _wake.wait(SWEEP_SEC)
        _wake.clear()
        try:
            _sweep()
            while (jid := _next()) is not None:
                run_one(jid)
        except Exception as e:  # noqa: BLE001
            print(f"[social] sweep: {e}", flush=True)


def start() -> None:
    global _started
    if _started:
        return
    _started = True
    threading.Thread(target=_loop, name="social", daemon=True).start()
