import subprocess
from pathlib import Path

import numpy as np

from autoeditaff import media

OUT = {"video_codec": "h264_nvenc", "nvenc_preset": "p6", "cq": 21, "max_bitrate": "10M",
       "audio_bitrate": "192k"}


def test_command_puts_cover_frames_first():
    from autoeditaff import package

    info = {"width": 1080, "height": 1920, "fps": 30.0, "has_audio": True, "duration": 5.0}
    args = package.build_command(Path("v.mp4"), Path("c.jpg"), Path("o.mp4"), info, OUT)
    graph = args[args.index("-filter_complex") + 1]
    assert "concat=n=2:v=1:a=1" in graph
    assert "scale=1080:1920" in graph
    assert "trim=end_frame=3" in graph
    line = " ".join(args)
    assert "-c:v h264_nvenc" in line and "-cq 21" in line and "-b:a 192k" in line


def _frame_rgb(video: Path, n: int) -> np.ndarray:
    p = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(video), "-vf", f"select=eq(n\\,{n}),scale=8:8",
         "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        capture_output=True, check=True)
    return np.frombuffer(p.stdout, dtype=np.uint8).reshape(8, 8, 3).astype(float)


def test_download_starts_on_the_cover(tmp_path):
    from autoeditaff import package

    video = tmp_path / "v.mp4"
    cover = tmp_path / "c.jpg"
    media.run_ffmpeg(["-f", "lavfi", "-i", "testsrc=size=320x568:rate=30:duration=1",
                      "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
                      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
                      str(video)])
    media.run_ffmpeg(["-f", "lavfi", "-i", "color=c=red:size=320x568", "-frames:v", "1",
                      str(cover)])
    out = tmp_path / "o.mp4"
    cfg = {**OUT, "video_codec": "libx264", "nvenc_preset": "medium"}
    r = package.make_download(video, cover, out, cfg)
    assert r["cover_frames"] == 3
    info = media.probe(out)
    assert abs(info["duration"] - (1.0 + 3 / 30)) < 0.05
    assert info["has_audio"]
    f0 = _frame_rgb(out, 0).mean(axis=(0, 1))
    assert f0[0] > 200 and f0[1] < 60 and f0[2] < 60
    f3 = _frame_rgb(out, 3).mean(axis=(0, 1))
    assert not (f3[0] > 200 and f3[1] < 60 and f3[2] < 60)
