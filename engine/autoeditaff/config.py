"""Settings from the environment and edit templates (YAML or JSON)."""

from __future__ import annotations

import copy
import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml
from dotenv import load_dotenv

PACKAGE_DIR = Path(__file__).resolve().parent
ENGINE_DIR = PACKAGE_DIR.parent
REPO_ROOT = ENGINE_DIR.parent
DEFAULT_TEMPLATE = PACKAGE_DIR / "templates" / "default.yaml"

load_dotenv(REPO_ROOT / ".env")


def _user_env_fallback(name: str) -> None:
    """Shells started before a `setx` don't see new user vars; read them from the registry."""
    if name in os.environ or os.name != "nt":
        return
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as k:
            os.environ[name] = str(winreg.QueryValueEx(k, name)[0])
    except OSError:
        pass


# Must happen before transformers / huggingface_hub are imported, so models land in
# C:\AIModels and never in the user profile or the repo.
for _var in ("HF_HOME", "OLLAMA_MODELS", "MEDIA_ROOT"):
    _user_env_fallback(_var)
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")


@dataclass(frozen=True)
class Settings:
    media_root: Path
    hf_home: Path | None
    ollama_url: str | None
    llm_model: str | None

    @property
    def work_root(self) -> Path:
        return self.media_root / "work"

    @property
    def output_root(self) -> Path:
        return self.media_root / "output"


def get_settings() -> Settings:
    media = Path(os.environ.get("MEDIA_ROOT", "./media"))
    if not media.is_absolute():
        media = (REPO_ROOT / media).resolve()
    hf = os.environ.get("HF_HOME")
    return Settings(
        media_root=media,
        hf_home=Path(hf) if hf else None,
        ollama_url=os.environ.get("OLLAMA_URL"),
        llm_model=os.environ.get("LLM_MODEL"),
    )


def deep_merge(base: dict[str, Any], over: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def _load_file(path: Path) -> dict[str, Any]:
    text = path.read_text(encoding="utf-8")
    data = json.loads(text) if path.suffix.lower() == ".json" else yaml.safe_load(text)
    return data or {}


def load_template(path: str | Path | None = None) -> dict[str, Any]:
    """Default template, overlaid with `path` if given, then env overrides."""
    tpl = _load_file(DEFAULT_TEMPLATE)
    if path:
        tpl = deep_merge(tpl, _load_file(Path(path)))
    s = get_settings()
    if s.ollama_url:
        tpl["llm"]["url"] = s.ollama_url
    if s.llm_model:
        tpl["llm"]["model"] = s.llm_model
    return tpl
