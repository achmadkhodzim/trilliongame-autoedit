"""Voice clean-up: measure steady background noise (AC, fan, hum) and remove it with DeepFilterNet.

DeepFilterNet's standalone CLI (deep-filter.exe, CPU, model built in) lives outside the repo,
by default in C:\\AIModels\\deepfilternet; set DEEP_FILTER to use another path."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path
from typing import Any

import numpy as np

from .media import run_ffmpeg

MODES = ("off", "auto", "always")
DEFAULT_EXE = Path(r"C:\AIModels\deepfilternet\deep-filter.exe")
_EPS = 1e-6


def exe_path() -> Path:
    return Path(os.environ.get("DEEP_FILTER") or DEFAULT_EXE)


def noise_profile(levels: list[float], words: list[dict[str, Any]], hop: float = 0.05,
                  margin: float = 0.15) -> dict[str, Any]:
    """Voice level (power mean of hops inside words) and background level (median of hops
    at least `margin` s from any word), from `media.audio_levels` dB values per `hop` s.
    `gap_db` = how far the background sits below the voice; small gap = noisy take."""
    lv = np.asarray(levels, dtype=float)
    inside = np.zeros(len(lv), bool)  # hop lies wholly within a word
    near = np.zeros(len(lv), bool)    # hop overlaps a word or its margin
    for w in words:
        s, e = float(w["s"]), float(w["e"])
        inside[int(np.ceil(s / hop - _EPS)):max(0, int(np.floor(e / hop + _EPS)))] = True
        near[max(0, int(np.floor((s - margin) / hop + _EPS))):
             max(0, int(np.ceil((e + margin) / hop - _EPS)))] = True
    voiced, quiet = lv[inside], lv[~near]
    voice_db = (round(float(10 * np.log10(np.mean(10 ** (np.array(voiced) / 10)))), 1)
                if voiced.size else None)
    quiet_sec = round(len(quiet) * hop, 2)
    noise_db = round(float(np.median(quiet)), 1) if quiet.size else None
    gap = round(voice_db - noise_db, 1) if voice_db is not None and noise_db is not None else None
    return {"voice_db": voice_db, "noise_db": noise_db, "gap_db": gap, "quiet_sec": quiet_sec}


def decide(cfg: dict[str, Any], profile: dict[str, Any]) -> tuple[bool, str]:
    """(clean?, why). off: never; always: every take; auto: when the background noise
    sits less than `auto_gap_db` below the voice (needs `min_quiet` s of pauses to judge)."""
    mode = cfg.get("mode", "off")
    if mode == "always":
        return True, "always"
    if mode != "auto":
        return False, "off"
    if profile.get("gap_db") is None or profile.get("quiet_sec", 0) < cfg.get("min_quiet", 1.0):
        return False, "auto: not enough pauses to measure the background"
    limit = cfg.get("auto_gap_db", 40)
    if profile["gap_db"] < limit:
        return True, f"auto: background {profile['gap_db']} dB below the voice (< {limit})"
    return False, f"auto: background {profile['gap_db']} dB below the voice, quiet enough"


def clean(video: Path, out_wav: Path, strength_db: float, exe: Path | None = None) -> Path:
    """Whole-take mono 48 kHz voice track with the noise removed, same timing as the video.
    `strength_db` caps how far the noise is pushed down (24 = medium; 100 = all the way)."""
    exe = exe or exe_path()
    tmp = out_wav.parent / "voice_tmp"
    shutil.rmtree(tmp, ignore_errors=True)
    (tmp / "out").mkdir(parents=True)
    try:
        src = tmp / "voice.wav"
        run_ffmpeg(["-v", "error", "-i", str(video), "-vn", "-ac", "1", "-ar", "48000",
                    "-c:a", "pcm_s16le", str(src)])
        subprocess.run([str(exe), "-D", "-a", str(strength_db), "-o", str(tmp / "out"), str(src)],
                       check=True, capture_output=True)
        (tmp / "out" / "voice.wav").replace(out_wav)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return out_wav
