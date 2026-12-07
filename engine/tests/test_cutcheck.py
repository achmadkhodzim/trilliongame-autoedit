import json

from autoeditaff import cutcheck


def _spec(text, t0, step=0.3):
    out, t = [], t0
    for x in text.split():
        out.append((x, round(t, 2), round(t + step - 0.02, 2), 0.9))
        t += step
    return out


def _job(tmp_path, name, words, retakes, fixes):
    d = tmp_path / name
    d.mkdir()
    tr = {"segments": [{"words": [{"w": w, "s": s, "e": e, "p": p} for w, s, e, p in words]}],
          "aligned": True}
    (d / "transcript.json").write_text(json.dumps(tr), encoding="utf-8")
    if retakes is not None:
        (d / "retakes.json").write_text(json.dumps(retakes), encoding="utf-8")
    (d / "probe.json").write_text(json.dumps({"duration": 20.0, "has_audio": False}))
    (d / "job.json").write_text(json.dumps({"template": None}))
    (d / "fixes.json").write_text(json.dumps(fixes), encoding="utf-8")
    return d


def test_restore_still_cut_is_reported_with_its_rule(tmp_path):
    words = _spec("mau beli yang lain.", 1.0) + [("dan", 2.3, 2.6, 0.9)] + _spec("ini dia.", 8.6)
    _job(tmp_path, "j1", words, {"drops": [], "rejected": []},
         {"items": [{"kind": "restore", "src": [2.3, 2.6], "text": "dan"}]})
    out = cutcheck.run(tmp_path, None)
    j = out["jobs"][0]
    assert out["totals"]["restores_still_cut"] == 1
    assert j["restores_still_cut"][0]["why"].startswith("retake:false_start")


def test_caption_and_hook_items_are_not_scored(tmp_path):
    words = _spec("mau beli yang lain.", 1.0)
    _job(tmp_path, "j1", words, {"drops": [], "rejected": []},
         {"items": [{"kind": "caption", "src": [1.0, 2.0], "text": "x"},
                    {"kind": "hook_off", "src": None}]})
    t = cutcheck.run(tmp_path, None)["totals"]
    assert t["restores"] == 0 and t["cuts"] == 0


def test_job_missing_retakes_is_skipped(tmp_path):
    _job(tmp_path, "j1", _spec("mau beli.", 1.0), None, {"items": []})
    out = cutcheck.run(tmp_path, None)
    assert out["jobs"] == []
    assert out["skipped"][0]["job"] == "j1"
    assert "retakes.json" in out["skipped"][0]["reason"]


def test_changed_cuts_lists_a_cut_the_new_rules_keep():
    before = {"job": "j1", "speech_cuts": [{"src": [2.3, 2.6], "text": "dan"}]}
    now = {"job": "j1", "keep": [[0.0, 20.0]]}
    assert cutcheck.changed_cuts(before, now, {"items": []}) == [
        {"job": "j1", "src": [2.3, 2.6], "text": "dan"}]
    fx = {"items": [{"kind": "restore", "src": [2.3, 2.6]}]}
    assert cutcheck.changed_cuts(before, now, fx) == []


def test_new_cuts_lists_speech_the_baseline_kept():
    before = {"job": "j1", "keep": [[0.0, 20.0]]}
    now = {"job": "j1", "speech_cuts": [{"src": [2.3, 2.6], "text": "dan"}]}
    assert cutcheck.new_cuts(before, now, {"items": []}) == [
        {"job": "j1", "src": [2.3, 2.6], "text": "dan"}]
    fx = {"items": [{"kind": "cut", "src": [2.2, 2.5]}]}
    assert cutcheck.new_cuts(before, now, fx) == []                  # a hand fix touches it
    assert cutcheck.new_cuts({"job": "j1", "keep": [[0.0, 2.4]]}, now, {"items": []}) == []
    assert cutcheck.new_cuts({"job": "j1"}, now, {"items": []}) == []  # old baseline, no keep


def test_run_reports_new_cut_against_baseline(tmp_path):
    words = _spec("mau beli yang lain.", 1.0) + [("dan", 2.3, 2.6, 0.9)] + _spec("ini dia.", 8.6)
    _job(tmp_path, "j1", words, {"drops": [], "rejected": []}, {"items": []})
    base = {"jobs": [{"job": "j1", "speech_cuts": [], "keep": [[0.0, 20.0]]}]}
    out = cutcheck.run(tmp_path, base)
    assert out["totals"]["new_cuts"] == 1
    assert out["jobs"][0]["new_cuts"][0]["text"] == "dan"


def test_job_missing_from_baseline_has_no_changed_cuts(tmp_path):
    _job(tmp_path, "j1", _spec("mau beli.", 1.0), {"drops": [], "rejected": []}, {"items": []})
    assert cutcheck.run(tmp_path, {"jobs": []})["totals"]["changed"] == 0


def test_saved_llm_answer_filters_rule_drops_and_adds_rejected():
    saved = {"drops": [{"id": 1, "kind": "retake", "reason": "rule: same opening"},
                       {"id": 2, "kind": "blooper", "reason": "kata lepas"}],
             "rejected": [{"id": 3, "kind": "repeat"}]}
    assert cutcheck.saved_llm_answer(saved) == [
        {"id": 2, "kind": "blooper", "reason": "kata lepas"},
        {"id": 3, "kind": "repeat", "reason": ""}]


def test_score_job_cuts_still_kept_and_half_boundary():
    rep = {"plan": {}, "words": [], "duration": 10.0, "keep": [[0.0, 2.0]]}
    fixes = {"items": [{"kind": "cut", "src": [1.0, 3.0], "text": "half"},     # exactly half kept
                       {"kind": "cut", "src": [1.5, 3.5], "text": "quarter"},  # a quarter kept
                       {"kind": "restore", "src": [1.0, 3.0], "text": "r"}]}   # half kept: not cut
    s = cutcheck.score_job("j", rep, fixes)
    assert s["cuts"] == 2 and s["restores"] == 1
    assert [x["text"] for x in s["cuts_still_kept"]] == ["half"]
    assert s["restores_still_cut"] == []


def _words():
    return [{"w": f"w{i}", "s": float(i), "e": i + 0.5} for i in range(8)]


def test_why_cut_branches():
    w = _words()
    plan = {"drops": [{"start": 0.0, "end": 0.5, "kind": "false_start", "reason": "r"}],
            "restarts": [{"i0": 2, "i1": 3}], "stutters": [{"i": 4}], "word_drops": [5]}
    assert cutcheck.why_cut(plan, w, [0.0, 0.5]) == "retake:false_start: r"
    assert cutcheck.why_cut(plan, w, [2.0, 2.5]) == "restart"
    assert cutcheck.why_cut(plan, w, [3.0, 3.5]) == "restart"
    assert cutcheck.why_cut(plan, w, [4.0, 4.5]) == "stutter"
    assert cutcheck.why_cut(plan, w, [5.0, 5.5]) == "word_drop"
    assert cutcheck.why_cut(plan, w, [6.0, 6.5]) == "trim"


def test_speech_cuts_only_gaps_with_a_word_midpoint():
    w = [{"w": "a", "s": 1.0, "e": 1.4}, {"w": "b", "s": 1.5, "e": 1.9}]
    out = cutcheck.speech_cuts([[0.0, 0.5], [2.0, 3.0]], w, 5.0)
    assert out == [{"src": [0.5, 2.0], "text": "a b"}]   # the 3.0-5.0 tail has no word


def test_run_reports_changed_cut_against_baseline(tmp_path):
    words = _spec("mau beli yang lain.", 1.0) + [("dan", 2.3, 2.6, 0.9)] + _spec("ini dia.", 2.9)
    _job(tmp_path, "j1", words, {"drops": [], "rejected": []}, {"items": []})
    base = {"jobs": [{"job": "j1", "speech_cuts": [{"src": [2.3, 2.6], "text": "dan"}]}]}
    out = cutcheck.run(tmp_path, base)
    assert out["totals"]["changed"] == 1
    assert out["changed"][0]["job"] == "j1" and out["changed"][0]["text"] == "dan"
