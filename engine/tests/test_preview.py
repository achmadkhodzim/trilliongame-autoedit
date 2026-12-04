from pathlib import Path

from autoeditaff import media

CROP = {"x": 0, "y": 10, "w": 1080, "h": 1920}


def test_preview_command_crops_and_keeps_fps(tmp_path):
    cmd = " ".join(media.preview_command(Path("a.MOV"), {"fps": 30.0, "hdr": False}, CROP,
                                         tmp_path / "p.mp4"))
    assert "crop=1080:1920:0:10,scale=540:-2,fps=30.0" in cmd
    assert "h264_nvenc" in cmd and "-g 15" in cmd


def test_preview_command_tonemaps_hdr(tmp_path):
    cmd = " ".join(media.preview_command(Path("a.MOV"), {"fps": 30.0, "hdr": True},
                                         {**CROP, "y": 0}, tmp_path / "p.mp4"))
    assert "tonemap=hable" in cmd
