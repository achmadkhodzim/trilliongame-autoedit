"""The download copy of a finished edit: the chosen cover as its first frames, then the edit.

TikTok and Shopee take a frame of the video as the cover (the first by default), so a cover
in the first frames is the cover on both without uploading an image.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .media import probe, run_ffmpeg

COVER_FRAMES = 3


def build_command(video: Path, cover: Path, out: Path, info: dict[str, Any],
                  out_cfg: dict[str, Any], frames: int = COVER_FRAMES) -> list[str]:
    """ffmpeg args (after `ffmpeg`): `frames` frames of the cover, silent, then the video."""
    w, h, fps = int(info["width"]), int(info["height"]), float(info["fps"])
    cover_sec = frames / fps
    args = ["-i", str(video),
            "-loop", "1", "-framerate", f"{fps:g}", "-t", f"{cover_sec + 1:.3f}", "-i", str(cover),
            "-f", "lavfi", "-t", f"{cover_sec:.6f}", "-i", "anullsrc=r=48000:cl=stereo"]
    f = [f"[1:v]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1,"
         f"format=yuv420p,trim=end_frame={frames},setpts=PTS-STARTPTS[cv]",
         "[0:v]setsar=1,format=yuv420p,setpts=PTS-STARTPTS[mv]",
         "[2:a]aformat=sample_rates=48000:channel_layouts=stereo[ca]"]
    if info.get("has_audio"):
        f.append("[0:a]aformat=sample_rates=48000:channel_layouts=stereo,"
                 "asetpts=PTS-STARTPTS[ma]")
    else:  # an edit without sound still needs a track to join onto
        args += ["-f", "lavfi", "-t", f"{float(info['duration']):.3f}",
                 "-i", "anullsrc=r=48000:cl=stereo"]
        f.append("[3:a]aformat=sample_rates=48000:channel_layouts=stereo[ma]")
    f.append("[cv][ca][mv][ma]concat=n=2:v=1:a=1[vout][aout]")
    return [*args, "-filter_complex", ";".join(f), "-map", "[vout]", "-map", "[aout]",
            "-c:v", out_cfg["video_codec"], "-preset", str(out_cfg["nvenc_preset"]),
            *(["-tune", "hq", "-rc", "vbr", "-cq", str(out_cfg["cq"]), "-b:v", "0"]
              if "nvenc" in out_cfg["video_codec"] else ["-crf", str(out_cfg["cq"])]),
            "-maxrate", str(out_cfg["max_bitrate"]), "-bufsize", "32M",
            "-profile:v", "high", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", str(out_cfg["audio_bitrate"]), "-movflags", "+faststart",
            str(out)]


def make_download(video: Path, cover: Path, out: Path, out_cfg: dict[str, Any],
                  frames: int = COVER_FRAMES) -> dict[str, Any]:
    info = probe(video)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.stem + ".part.mp4")
    run_ffmpeg(["-v", "error", *build_command(video, cover, tmp, info, out_cfg, frames)])
    tmp.replace(out)
    return {"path": str(out), "duration": round(probe(out)["duration"], 3),
            "cover_frames": frames}
