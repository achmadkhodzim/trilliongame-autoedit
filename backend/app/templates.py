"""Edit templates: YAML overlays on the engine's default.yaml, stored in $MEDIA_ROOT/templates.

`default` is the engine default plus an optional overlay (templates/default.yaml; delete = reset).
Global settings (models etc.) are a second
overlay applied under every template. The job gets one merged overlay file in its work dir.
"""

from __future__ import annotations

import copy
import re
from pathlib import Path
from typing import Any

import yaml

from . import db
from .config import DEFAULT_TEMPLATE, bgm_dir, fonts_dir, templates_dir
from .errors import coded

NAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,39}$")


def deep_merge(base: dict[str, Any], over: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def base() -> dict[str, Any]:
    return yaml.safe_load(DEFAULT_TEMPLATE.read_text(encoding="utf-8")) or {}


def _file(name: str) -> Path:
    if not NAME_RE.match(name):
        raise coded(ValueError("template name: letters, digits, space, - or _ (max 40)"),
                    "bad_template_name")
    return templates_dir() / f"{name}.yaml"


def list_templates() -> list[dict[str, Any]]:
    out = [{"name": "default", "overlay": get_overlay("default"), "builtin": True,
            "customized": _file("default").exists()}]
    for p in sorted(templates_dir().glob("*.yaml")):
        if p.stem == "default":
            continue
        out.append({"name": p.stem, "overlay": yaml.safe_load(p.read_text(encoding="utf-8")) or {},
                    "builtin": False, "customized": False})
    return out


def get_overlay(name: str) -> dict[str, Any]:
    p = _file(name)
    if not p.exists():
        if name == "default":
            return {}
        raise KeyError(name)
    return yaml.safe_load(p.read_text(encoding="utf-8")) or {}


def save(name: str, overlay: dict[str, Any]) -> None:
    _file(name).write_text(yaml.safe_dump(overlay, allow_unicode=True, sort_keys=False),
                           encoding="utf-8")


def delete(name: str) -> None:
    p = _file(name)
    if p.exists():
        p.unlink()


def global_overlay() -> dict[str, Any]:
    return db.get_setting("engine_overrides", {}) or {}


def job_overlay(name: str) -> dict[str, Any]:
    """Overlay written next to a job: global settings, then the template."""
    ov = deep_merge(global_overlay(), get_overlay(name))
    cap = ov.setdefault("captions", {})
    if not cap.get("fonts_dir") and any(fonts_dir().iterdir()):
        cap["fonts_dir"] = str(fonts_dir())
    return ov


def bgm_path(overlay: dict[str, Any]) -> Path | None:
    f = (overlay.get("bgm") or {}).get("file")
    if not f:
        return None
    p = bgm_dir() / Path(f).name
    return p if p.exists() else None


def write_job_template(job_dir: Path, name: str) -> tuple[Path, Path | None]:
    ov = job_overlay(name)
    job_dir.mkdir(parents=True, exist_ok=True)
    p = job_dir / "template.yaml"
    p.write_text(yaml.safe_dump(ov, allow_unicode=True, sort_keys=False), encoding="utf-8")
    return p, bgm_path(ov)
