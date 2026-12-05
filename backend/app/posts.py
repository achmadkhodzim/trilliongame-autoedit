"""Download records (and, later, upload reports): who took which video."""

from __future__ import annotations

import time
from typing import Any

from . import db


def record_download(job_id: str, user_id: str, file_name: str) -> None:
    with db.conn() as c:
        c.execute("INSERT INTO downloads (job_id, user_id, file_name, at) VALUES (?,?,?,?)",
                  (job_id, user_id, file_name, time.time()))


def downloads_of(job_id: str) -> list[dict[str, Any]]:
    """Newest first."""
    with db.conn() as c:
        rows = c.execute(
            "SELECT d.user_id, u.display_name, d.file_name, d.at FROM downloads d "
            "LEFT JOIN users u ON u.id = d.user_id WHERE d.job_id=? ORDER BY d.at DESC, d.id DESC",
            (job_id,)).fetchall()
    return [{"user_id": r["user_id"], "display_name": r["display_name"] or r["user_id"],
             "file_name": r["file_name"], "at": r["at"]} for r in rows]
