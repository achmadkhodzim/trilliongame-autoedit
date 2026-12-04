"""Hook for job-finished notifications. Phase 3 plugs the Telegram bot in here.

Settings (token, chat id) are already stored from the Settings page under the
`telegram` key; nothing is sent until phase 3 implements `job_finished`.
"""

from __future__ import annotations

from typing import Any

from . import db, events


def telegram_settings() -> dict[str, Any]:
    return db.get_setting("telegram", {}) or {}


def job_finished(job: dict[str, Any] | None) -> None:
    if not job:
        return
    events.job_event(job)
    cfg = telegram_settings()
    if not cfg.get("enabled") or not cfg.get("token"):
        return
    # Phase 3: send job["status"], product name and the output link to cfg["chat_id"].
