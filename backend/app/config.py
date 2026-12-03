"""Paths shared with the engine. MEDIA_ROOT resolves exactly like engine/autoeditaff/config.py."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

APP_DIR = Path(__file__).resolve().parent
BACKEND_DIR = APP_DIR.parent
REPO_ROOT = BACKEND_DIR.parent
ENGINE_DIR = REPO_ROOT / "engine"
WEB_DIST = REPO_ROOT / "web" / "dist"
DEFAULT_TEMPLATE = ENGINE_DIR / "autoeditaff" / "templates" / "default.yaml"

load_dotenv(REPO_ROOT / ".env")

VIDEO_EXT = {".mp4", ".mov", ".mkv", ".m4v", ".webm"}
AUDIO_EXT = {".mp3", ".m4a", ".wav", ".aac", ".ogg", ".flac"}
FONT_EXT = {".ttf", ".otf"}


def media_root() -> Path:
    m = Path(os.environ.get("MEDIA_ROOT", "./media"))
    return m if m.is_absolute() else (REPO_ROOT / m).resolve()


def sub(name: str) -> Path:
    d = media_root() / name
    d.mkdir(parents=True, exist_ok=True)
    return d


def input_dir() -> Path:
    return sub("input")


def output_dir() -> Path:
    return sub("output")


def work_dir() -> Path:
    return sub("work")


def products_dir() -> Path:
    return sub("products")


def templates_dir() -> Path:
    return sub("templates")


def bgm_dir() -> Path:
    return sub("assets/bgm")


def fonts_dir() -> Path:
    return sub("assets/fonts")


def db_path() -> Path:
    return media_root() / "dashboard.sqlite3"


def engine_cmd() -> list[str]:
    """Run the engine from its own venv (keeps torch out of the API process)."""
    rel = "Scripts/autoeditaff.exe" if os.name == "nt" else "bin/autoeditaff"
    exe = ENGINE_DIR / ".venv" / rel
    if exe.exists():
        return [str(exe)]
    return ["uv", "run", "--project", str(ENGINE_DIR), "autoeditaff"]
