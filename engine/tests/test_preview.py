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


def test_timeline_save_stale_edl_reports_changed(tmp_path):
    import json
    import os

    from autoeditaff import handedit
    from autoeditaff.cli import timeline_save
    from autoeditaff.job import Job

    job = Job("t", tmp_path)
    job.write("probe.json", {"duration": 14.0, "fps": 30.0})
    job.write("transcript.json", {"segments": [{"words": [{"w": "a", "s": 1.0, "e": 1.4}]}]})
    job.write("edl.json", {"segments": [{"role": "main", "src": [0.0, 5.0], "out": [0.0, 5.0]}]})
    r = timeline_save(job, [[0.0, 3.0]], False)  # fresh EDL: real change
    assert r["changed"] is True
    fx = job.read("fixes.json")
    assert handedit.hand_cuts(fx) == [(3.0, 5.0)]
    t = job.path("edl.json").stat().st_mtime
    os.utime(job.path("fixes.json"), (t + 10, t + 10))  # EDL now older than fixes
    assert timeline_save(job, [[0.0, 3.0]], False)["changed"] is True  # no diff, stale
    r = timeline_save(job, [[0.0, 5.0]], False)  # undo the saved cut
    assert r["changed"] is True and handedit.hand_cuts(job.read("fixes.json")) == []
    os.utime(job.path("edl.json"), (t + 20, t + 20))
    os.utime(job.path("fixes.json"), (t + 10, t + 10))
    assert timeline_save(job, [[0.0, 5.0]], False)["changed"] is False
    json.dumps(r)


def test_timeline_save_says_where_to_rerun_from(tmp_path):
    from autoeditaff.cli import timeline_save
    from autoeditaff.job import Job

    job = Job("t", tmp_path)
    job.write("probe.json", {"duration": 14.0, "fps": 30.0})
    job.write("transcript.json", {"segments": [{"words": [{"w": "Ocarin", "s": 1.0, "e": 1.4}]}]})
    job.write("edl.json", {"segments": [{"role": "main", "src": [0.0, 5.0], "out": [0.0, 5.0]}]})
    cap = [{"s": 1.0, "e": 1.4, "text": "Octarine"}]
    r = timeline_save(job, [[0.0, 5.0]], False, cap)  # words only: captions onward
    assert r["changed"] is True and r["from_step"] == "captions"
    assert [i["new_text"] for i in r["edits"]] == ["Octarine"]
    r = timeline_save(job, [[0.0, 5.0]], False, cap)
    assert r["changed"] is False and r["from_step"] is None
    r = timeline_save(job, [[0.0, 3.0]], False, [])  # a cut too: from the cut
    assert r["from_step"] == "edl" and len(r["edits"]) == 2
    r = timeline_save(job, [[0.0, 3.0]], True, [])
    assert r["from_step"] == "hook"
