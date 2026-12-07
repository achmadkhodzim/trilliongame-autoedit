"""Thin wrappers over ffprobe/ffmpeg. Output is parsed into small dicts, never dumped."""

from __future__ import annotations

import json
import re
import subprocess
import wave
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np

FFMPEG = "ffmpeg"
FFPROBE = "ffprobe"


class FFmpegError(RuntimeError):
    pass


def run_ffmpeg(args: list[str], cwd: Path | None = None) -> str:
    """Run ffmpeg quietly; raise with only the last stderr lines on failure."""
    cmd = [FFMPEG, "-hide_banner", "-nostdin", "-y", *args]
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                       errors="replace")
    if p.returncode != 0:
        tail = "\n".join(p.stderr.strip().splitlines()[-15:])
        raise FFmpegError(f"ffmpeg failed ({p.returncode}):\n{tail}")
    return p.stderr


def probe(path: Path) -> dict[str, Any]:
    p = subprocess.run(
        [FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams",
         str(path)],
        capture_output=True, text=True, encoding="utf-8", errors="replace", check=True,
    )
    data = json.loads(p.stdout)
    v = next((s for s in data["streams"] if s["codec_type"] == "video"), None)
    a = next((s for s in data["streams"] if s["codec_type"] == "audio"), None)
    if v is None:
        raise ValueError(f"no video stream in {path.name}")
    w, h = int(v["width"]), int(v["height"])
    rot = 0
    for sd in v.get("side_data_list", []) or []:
        if "rotation" in sd:
            rot = int(sd["rotation"])
    rot = int(v.get("tags", {}).get("rotate", rot))
    if abs(rot) % 180 == 90:  # ffmpeg autorotates on decode, so report display size
        w, h = h, w
    num, den = (v.get("avg_frame_rate") or "30/1").split("/")
    fps = float(num) / float(den) if float(den) else 30.0
    return {
        "path": str(path),
        "duration": float(data["format"].get("duration", v.get("duration", 0))),
        "width": w,
        "height": h,
        "fps": round(fps, 3),
        "vcodec": v.get("codec_name"),
        "pix_fmt": v.get("pix_fmt"),
        "color_transfer": v.get("color_transfer"),
        # iPhone HDR is HLG (arib-std-b67); PQ is smpte2084. Both need tone-mapping to SDR.
        "hdr": v.get("color_transfer") in ("arib-std-b67", "smpte2084"),
        "has_audio": a is not None,
        "acodec": a.get("codec_name") if a else None,
        "sample_rate": int(a["sample_rate"]) if a else None,
    }


TONEMAP = ("zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,"
           "zscale=t=bt709:m=bt709:r=tv,format=yuv420p")


def sdr_prefix(info: dict[str, Any]) -> str:
    """Filter prefix that tone-maps HDR sources to SDR bt709 ('' for SDR)."""
    return TONEMAP + "," if info.get("hdr") else ""


def preview_command(src: Path, info: dict[str, Any], crop: dict[str, int], out: Path,
                    short: int = 540) -> list[str]:
    """ffmpeg args for a low-res 9:16 copy of the take (the crop the render starts from)."""
    fps = info["fps"]
    vf = (f"{sdr_prefix(info)}crop={crop['w']}:{crop['h']}:{crop['x']}:{crop['y']},"
          f"scale={short}:-2,fps={fps}")
    return ["-y", "-hide_banner", "-v", "error", "-i", str(src), "-vf", vf,
            "-c:v", "h264_nvenc", "-preset", "p4", "-cq", "28",
            "-g", str(max(1, round(fps / 2))), "-c:a", "aac", "-b:a", "96k",
            "-movflags", "+faststart", str(out)]


def extract_audio(video: Path, out_wav: Path, sr: int = 16000) -> Path:
    run_ffmpeg(["-v", "error", "-i", str(video), "-vn", "-ac", "1", "-ar", str(sr),
                "-c:a", "pcm_s16le", str(out_wav)])
    return out_wav


_SIL_START = re.compile(r"silence_start: (-?[\d.]+)")
_SIL_END = re.compile(r"silence_end: (-?[\d.]+)")


def detect_silences(media: Path, noise_db: float, min_dur: float,
                    duration: float) -> list[tuple[float, float]]:
    err = run_ffmpeg(["-i", str(media), "-vn", "-af",
                      f"silencedetect=noise={noise_db}dB:d={min_dur}", "-f", "null", "-"])
    out: list[tuple[float, float]] = []
    start: float | None = None
    for line in err.splitlines():
        if m := _SIL_START.search(line):
            start = max(0.0, float(m.group(1)))
        elif (m := _SIL_END.search(line)) and start is not None:
            out.append((start, float(m.group(1))))
            start = None
    if start is not None:
        out.append((start, duration))
    return out


def audio_levels(wav: Path, hop: float = 0.05) -> list[float]:
    """RMS level in dBFS per `hop` seconds of a mono PCM16 wav (e.g. audio16k.wav)."""
    with wave.open(str(wav), "rb") as w:
        sr, ch = w.getframerate(), w.getnchannels()
        x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    n = int(round(sr * hop))
    k = len(x) // n
    if k == 0:
        return []
    rms = np.sqrt(np.mean(x[:k * n].reshape(k, n) ** 2, axis=1)) + 1e-9
    return [round(float(v), 1) for v in 20 * np.log10(rms)]


def frame_at(video: Path, t: float, width: int,
             info: dict[str, Any] | None = None) -> np.ndarray:
    """One RGB uint8 frame at `t`, downscaled to `width` (for a model, never for reading)."""
    info = info or probe(video)
    h = int(round(info["height"] * width / info["width"] / 2) * 2)
    out = subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-ss", f"{t:.2f}", "-i", str(video),
                          "-frames:v", "1", "-vf",
                          f"{sdr_prefix(info)}scale={width}:{h}:flags=area",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(out, np.uint8).reshape(h, width, 3)


def iter_frames(video: Path, fps: float, width: int) -> Iterator[tuple[float, np.ndarray]]:
    """Yield (time, RGB uint8 HxWx3) frames sampled at `fps`, downscaled to `width`."""
    info = probe(video)
    w = width
    h = int(round(info["height"] * width / info["width"] / 2) * 2)
    cmd = [FFMPEG, "-v", "error", "-nostdin", "-i", str(video), "-an",
           "-vf", f"fps={fps},{sdr_prefix(info)}scale={w}:{h}:flags=area",
           "-f", "rawvideo", "-pix_fmt", "rgb24",
           "pipe:1"]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    assert proc.stdout is not None
    size = w * h * 3
    i = 0
    try:
        while True:
            buf = proc.stdout.read(size)
            if len(buf) < size:
                break
            yield (i / fps, np.frombuffer(buf, np.uint8).reshape(h, w, 3))
            i += 1
    finally:
        proc.stdout.close()
        proc.wait()
