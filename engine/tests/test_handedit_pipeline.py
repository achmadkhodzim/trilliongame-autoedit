import copy

from autoeditaff import handedit, notefix, pipeline
from autoeditaff.config import load_template
from autoeditaff.job import open_job

TPL = copy.deepcopy(load_template(None))
TPL["zoom"]["enabled"] = False
PROBE = {"path": "x.mp4", "duration": 12.0, "width": 1080,
         "height": 1920, "fps": 30.0, "has_audio": True}
WORD = {"w": "a", "s": 0.1, "e": 0.3, "p": 1.0}
TRANSCRIPT = {"segments": [{"start": 0, "end": 12, "text": "x", "words": [WORD]}],
              "n_words": 1, "n_segments": 1}


def _job(tmp_path, monkeypatch, fixes=None):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    job = open_job("j1")
    job.write("probe.json", PROBE)
    job.write("transcript.json", TRANSCRIPT)
    job.write("job.json", {"job_id": "j1", "video": "x.mp4", "product": "p", "bgm": None,
                           "template": None})
    if fixes is not None:
        job.write("fixes.json", fixes)
    return job


def _covers(src, s, e):
    return any(a <= s and e <= b for a, b in src)


def test_timeline_items_are_not_soft_trim_inputs():
    fx = handedit.merge(None, [(1.0, 2.0)], [(5.0, 6.0)], [])
    fx["items"].append({"id": "n", "kind": "cut", "src": [8.0, 9.0], "text": "",
                        "new_text": None, "label": ""})
    assert notefix.cuts(fx) == [(8.0, 9.0)] and notefix.restores(fx) == []


def test_timeline_hook_off_still_counts():
    assert notefix.hook_off(handedit.merge(None, [], [], [], hook_off=True))


def test_hand_edits_survive_a_replanned_trim(tmp_path, monkeypatch):
    job = _job(tmp_path, monkeypatch, fixes=handedit.merge(None, [(3.0, 4.0)], [(9.0, 10.0)], []))
    meta = job.read("job.json")
    for keep in ([[0.0, 9.0]], [[0.5, 8.7]]):
        e = pipeline._build_edl(job, meta, TPL, {"keep": keep, "duration_kept": 0})
        src = [s["src"] for s in e["segments"] if s["role"] == "main"]
        assert _covers(src, 3.0, 4.0) is False and _covers(src, 9.0, 10.0) is True


def test_review_is_skipped_once_after_a_timeline_save(tmp_path, monkeypatch):
    job = _job(tmp_path, monkeypatch)
    job.write("skip_review.json", {"by": "timeline"})
    job.write("silences.json", {"keep": [[0.0, 9.0]], "duration_kept": 9.0})
    before = job.read("silences.json")
    assert pipeline.step_review(job)["status"] == "skipped"
    assert not job.has("skip_review.json") and job.read("silences.json") == before
    assert not job.has("silences.base.json")


def test_review_items_inside_hand_ranges_are_not_reported():
    items = [{"id": "in", "src": [3.2, 3.6]}, {"id": "out", "src": [6.0, 6.5]},
             {"id": "edge", "src": [9.5, 10.5]}, {"id": "nosrc"}]
    kept = pipeline._off_hand(items, [(3.0, 4.0), (10.0, 11.0)])
    assert [i["id"] for i in kept] == ["out", "nosrc"]
