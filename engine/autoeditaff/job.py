"""Per-job work directory: every step reads and writes compact JSON here."""

from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .config import get_settings


def _slug(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return s[:40] or "job"


@dataclass(frozen=True)
class Job:
    job_id: str
    dir: Path

    def path(self, name: str) -> Path:
        return self.dir / name

    def read(self, name: str) -> Any:
        return json.loads(self.path(name).read_text(encoding="utf-8"))

    def write(self, name: str, data: Any) -> Path:
        p = self.path(name)
        p.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        return p

    def has(self, name: str) -> bool:
        return self.path(name).exists()


def new_job_id(video: Path) -> str:
    return f"{time.strftime('%Y%m%d-%H%M%S')}-{_slug(video.stem)}"


def open_job(job_id: str | None = None, video: Path | None = None) -> Job:
    root = get_settings().work_root
    if job_id is None:
        if video is None:
            raise ValueError("need job_id or video")
        job_id = new_job_id(video)
    d = root / job_id
    d.mkdir(parents=True, exist_ok=True)
    return Job(job_id, d)
