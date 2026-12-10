"""Export your voice from edited videos as WAV samples for voice cloning (e.g. ElevenLabs).

uv run --project engine python scripts/export_voice.py [--skip IMG_6340 IMG_6341 ...]

Takes the ORIGINAL sound of each video with the edit's own cuts (no music, no repeated hook,
no noise removal) and evens out the loudness. Writes to MEDIA_ROOT/voice_samples/:
  clips/    one WAV per video, numbered from the quietest background to the noisiest
  upload/   the same clips joined into files of about 10 minutes, in the same order
  index.json   what is in each file
Changes nothing in the jobs or the takes.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
import subprocess
import wave
from pathlib import Path

import numpy as np

from autoeditaff.config import get_settings
from autoeditaff.media import FFMPEG, audio_levels
from autoeditaff.trim import all_words
from autoeditaff.voice import noise_profile

SR = 48000
FADE = int(0.005 * SR)      # no clicks at the cuts
PAUSE = int(0.4 * SR)       # silence between videos in a joined file
VOICE_DB = -20.0            # voice level after evening out
PEAK = 10 ** (-3 / 20)      # never louder than -3 dBFS
PART_SEC = 600


def merge(spans: list[tuple[float, float]]) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    for a, b in sorted(spans):
        if out and a <= out[-1][1] + 0.001:
            out[-1] = (out[-1][0], max(b, out[-1][1]))
        else:
            out.append((a, b))
    return out


def decode(video: Path) -> np.ndarray:
    raw = subprocess.run([str(FFMPEG), "-v", "error", "-nostdin", "-i", str(video), "-vn",
                          "-ac", "1", "-ar", str(SR), "-f", "f32le", "pipe:1"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32)


def cut(x: np.ndarray, spans: list[tuple[float, float]]) -> np.ndarray:
    parts = []
    for a, b in spans:
        p = x[round(a * SR):round(b * SR)].copy()
        n = min(FADE, len(p) // 2)
        if n:
            ramp = np.linspace(0, 1, n, dtype=np.float32)
            p[:n] *= ramp
            p[-n:] *= ramp[::-1]
        parts.append(p)
    return np.concatenate(parts) if parts else np.zeros(0, np.float32)


def write(path: Path, x: np.ndarray) -> None:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip", nargs="*", default=[], help="video names to leave out")
    a = ap.parse_args()
    skip = {Path(s).stem.lower() for s in a.skip}

    st = get_settings()
    con = sqlite3.connect(f"file:{(st.media_root / 'dashboard.sqlite3').as_posix()}?mode=ro",
                          uri=True)
    jobs = [r[0] for r in con.execute("select id from jobs where status='done' order by created")]
    con.close()

    items, seen = [], set()
    for jid in jobs:
        work = st.work_root / jid
        if not (work / "edl.json").exists():
            continue
        edl = load(work / "edl.json")
        video = Path(edl["source"])
        if video in seen or video.stem.lower() in skip:
            continue
        seen.add(video)
        prof = noise_profile(audio_levels(work / "audio16k.wav"),
                             all_words(load(work / "transcript.json")))
        spans = merge([tuple(s["src"]) for s in edl["segments"] if s["role"] == "main"])
        items.append({"video": video, "job": jid, "spans": spans, **prof})
    # quietest background first; a take with no measurable background goes last
    items.sort(key=lambda i: -(i["gap_db"] if i["gap_db"] is not None else -1))

    out = st.media_root / "voice_samples"
    for sub in ("clips", "upload"):
        shutil.rmtree(out / sub, ignore_errors=True)
        (out / sub).mkdir(parents=True)

    index, part, length, n_part = [], [], 0, 1

    def flush() -> None:
        nonlocal part, length, n_part
        if part:
            write(out / "upload" / f"voice_{n_part:02d}.wav", np.concatenate(part))
            part, length, n_part = [], 0, n_part + 1

    for n, it in enumerate(items, 1):
        x = cut(decode(it["video"]), it["spans"])
        gain = 10 ** ((VOICE_DB - (it["voice_db"] or VOICE_DB)) / 20)
        top = float(np.abs(x).max()) if len(x) else 0.0
        if top * gain > PEAK:
            gain = PEAK / top
        x = x * gain
        if length and (length + len(x)) / SR > PART_SEC:
            flush()
        name = f"{n:03d}_{it['video'].stem}.wav"
        write(out / "clips" / name, x)
        index.append({"clip": name, "job": it["job"], "sec": round(len(x) / SR, 1),
                      "gap_db": it["gap_db"], "gain_db": round(float(20 * np.log10(gain)), 1),
                      "upload": f"voice_{n_part:02d}.wav", "at": round(length / SR, 1)})
        part += [x, np.zeros(PAUSE, np.float32)]
        length += len(x) + PAUSE
    flush()
    (out / "index.json").write_text(json.dumps(index, indent=1), encoding="utf-8")
    total = sum(i["sec"] for i in index) / 60
    print(f"{len(index)} videos, {total:.1f} min, {n_part - 1} upload files -> {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
