"""File explorer over a few MEDIA_ROOT folders, with the jobs that use each file."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from . import accounts, db
from .config import VIDEO_EXT, media_root
from .scope import Scope, sees_account

ROOTS = ("input", "output", "inbox", "reference")
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp"}


def safe_path(rel: str) -> Path:
    """Resolve `rel` inside one of ROOTS; raise ValueError when it escapes."""
    rel = rel.strip("/\\")
    top = rel.replace("\\", "/").split("/")[0] if rel else ""
    if top not in ROOTS:
        raise ValueError("folder not allowed")
    base = (media_root() / top).resolve()
    p = (media_root() / rel).resolve()
    if p != base and base not in p.parents:
        raise ValueError("path escapes folder")
    return p


def _kind(p: Path) -> str:
    s = p.suffix.lower()
    return "video" if s in VIDEO_EXT or s == ".mp4" else "image" if s in IMAGE_EXT else "other"


def _job_index() -> dict[str, list[dict[str, Any]]]:
    """Map lowercased file name -> jobs (newest first) that read or wrote it."""
    idx: dict[str, list[dict[str, Any]]] = {}
    for j in db.list_jobs(1000):
        brief = {"id": j["id"], "status": j["status"], "step": j["step"],
                 "progress": j["progress"], "created": j["created"],
                 "role": "source", "account_id": j.get("account_id")}
        idx.setdefault(Path(j["video"]).name.lower(), []).append(brief)
        for p, role in [(j.get("output"), "output"),
                        *((t, "thumbnail") for t in (j.get("thumbnails") or []))]:
            if p:
                idx.setdefault(Path(p).name.lower(), []).append({**brief, "role": role})
    return idx


def visible(s: Scope, rel: str, idx: dict[str, list[dict[str, Any]]] | None = None) -> bool:
    """Whether the scope may see the file or folder `rel` (relative to MEDIA_ROOT): takes follow
    their account folder (loose ones: videos without an account), renders follow the jobs that
    use them (a file no job uses: owner only), the other roots are open."""
    if s.all or not rel.strip("/\\"):
        return True
    try:  # judge the real place: `..`, `.` and backslashes must not reach another account
        p = safe_path(rel)
    except ValueError:
        return False
    parts = list(p.relative_to(media_root().resolve()).parts)
    if len(parts) < 2:
        return True
    if parts[0] == "input":
        for a in accounts.list_accounts():
            if a["folder"].lower() == parts[1].lower():
                return sees_account(s, a["id"])
        return s.no_account
    if parts[0] == "output":
        jobs = (idx if idx is not None else _job_index()).get(parts[-1].lower(), [])
        return bool(jobs) and all(sees_account(s, j.get("account_id")) for j in jobs)
    return True


def visible_path(s: Scope, p: Path) -> bool:
    """`visible` for a file or folder given as a path."""
    try:
        rel = p.resolve().relative_to(media_root().resolve()).as_posix()
    except ValueError:
        return False
    return visible(s, rel)


def listing(rel: str, s: Scope | None = None) -> dict[str, Any]:
    if not rel.strip("/\\"):
        entries = []
        for r in ROOTS:
            p = media_root() / r
            if p.is_dir():
                n = sum(1 for x in p.iterdir() if x.is_file())
                entries.append({"name": r, "path": r, "dir": True, "files": n})
        return {"path": "", "entries": entries}
    d = safe_path(rel)
    if not d.is_dir() or (s is not None and not visible(s, rel)):
        raise FileNotFoundError(rel)
    idx = _job_index()
    entries = []
    for p in d.iterdir():
        st = p.stat()
        relp = p.relative_to(media_root()).as_posix()
        if s is not None and not visible(s, relp, idx):
            continue
        if p.is_dir():
            entries.append({"name": p.name, "path": relp, "dir": True,
                            "files": sum(1 for x in p.iterdir() if x.is_file()),
                            "modified": st.st_mtime})
            continue
        entries.append({"name": p.name, "path": relp, "dir": False, "kind": _kind(p),
                        "size_mb": round(st.st_size / 1e6, 2), "modified": st.st_mtime,
                        "jobs": [{k: v for k, v in j.items() if k != "account_id"}
                                 for j in idx.get(p.name.lower(), [])
                                 if s is None or sees_account(s, j.get("account_id"))]})
    entries.sort(key=lambda e: (not e["dir"], -(e.get("modified") or 0)))
    return {"path": Path(rel.strip("/\\")).as_posix(), "entries": entries}


def video_thumb(p: Path) -> Path | None:
    """Cached poster frame (320px tall JPEG) for a video, made with ffmpeg on first use."""
    import hashlib
    import subprocess

    st = p.stat()
    key = hashlib.sha1(f"{p}|{st.st_mtime}|{st.st_size}".encode()).hexdigest()[:20]
    out = media_root() / ".cache" / "thumbs" / f"{key}.jpg"
    if out.exists():
        return out
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".tmp.jpg")
    for ss in ("1", "0"):  # very short clips have no frame at 1 s
        r = subprocess.run(
            ["ffmpeg", "-v", "error", "-nostdin", "-y", "-ss", ss, "-i", str(p),
             "-frames:v", "1", "-vf", "scale=-2:320", "-q:v", "5", str(tmp)],
            capture_output=True, timeout=30,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if r.returncode == 0 and tmp.exists() and tmp.stat().st_size:
            tmp.replace(out)
            return out
    tmp.unlink(missing_ok=True)
    return None
