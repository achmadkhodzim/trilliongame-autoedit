"""Render cover thumbnails from HTML templates (covers/<name>/index.html) with Playwright."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from .config import PACKAGE_DIR

COVERS_DIR = PACKAGE_DIR / "covers"
DEFAULT_BROWSERS_PATH = r"C:\AIModels\playwright"
VIEWPORT = {"width": 1080, "height": 1920}


def _browsers_env() -> None:
    """Chromium lives outside the repo; honour an existing PLAYWRIGHT_BROWSERS_PATH."""
    os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", DEFAULT_BROWSERS_PATH)


def template_dir(name: str) -> Path:
    d = COVERS_DIR / name
    if not (d / "index.html").is_file():
        raise KeyError(f"unknown cover template: {name}")
    return d


def chromium_available() -> bool:
    _browsers_env()
    try:
        from playwright.sync_api import sync_playwright

        with sync_playwright() as p:
            return Path(p.chromium.executable_path).exists()
    except Exception:
        return False


def _render(frames: list[Path], title: str, tagline: str | None, template: str,
            out_paths: list[Path | None], quality: int,
            options: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    if len(frames) != len(out_paths):
        raise ValueError("frames and out_paths must have the same length")
    from playwright.sync_api import sync_playwright

    page_url = (template_dir(template) / "index.html").resolve().as_uri()
    infos: list[dict[str, Any]] = []
    _browsers_env()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            page = browser.new_page(viewport=VIEWPORT, device_scale_factor=1)
            for frame, out in zip(frames, out_paths, strict=True):
                page.goto(page_url)
                info = page.evaluate(
                    "args => window.renderCover(args)",
                    {"photo": Path(frame).resolve().as_uri(), "title": title, "tagline": tagline,
                     "options": options or {}},
                )
                infos.append(info)
                if out is not None:
                    Path(out).parent.mkdir(parents=True, exist_ok=True)
                    page.screenshot(path=str(out), type="jpeg", quality=quality)
        finally:
            browser.close()
    return infos


def render_covers(frames: list[Path], title: str, tagline: str | None, template: str,
                  out_paths: list[Path], quality: int = 92,
                  options: dict[str, Any] | None = None) -> list[Path]:
    """Render one 1080x1920 JPEG per frame using a single browser."""
    render_covers_info(frames, title, tagline, template, out_paths, quality, options)
    return [Path(o) for o in out_paths]


def render_covers_info(frames: list[Path], title: str, tagline: str | None, template: str,
                       out_paths: list[Path], quality: int = 92,
                       options: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """Like render_covers but returns the per-cover template info (incl. `overflow`).
    options: template style knobs from the edit template's `cover` block (e.g. blur)."""
    return _render(frames, title, tagline, template, list(out_paths), quality, options)


def render_info(frame: Path, title: str, tagline: str | None, template: str,
                options: dict[str, Any] | None = None) -> dict[str, Any]:
    """Run the template without saving; returns {overflow, title_text, tagline_text, ...}."""
    return _render([frame], title, tagline, template, [None], 92, options)[0]
