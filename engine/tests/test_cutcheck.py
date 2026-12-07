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


def _w(*spec):
    return [{"w": w, "s": s, "e": e} for w, s, e in spec]


def test_changed_cuts_lists_words_the_new_rules_keep():
    words = _w(("mau", 1.0, 1.3), ("dan", 2.3, 2.6), ("ini", 3.0, 3.3))
    before = {"job": "j1", "keep": [[0.0, 2.0], [2.9, 5.0]]}
    now = {"job": "j1", "keep": [[0.0, 20.0]]}
    assert cutcheck.changed_cuts(before, now, words, {"items": []}) == [
        {"job": "j1", "src": [2.3, 2.6], "text": "dan", "words": 1}]
    fx = {"items": [{"kind": "restore", "src": [2.3, 2.6]}]}
    assert cutcheck.changed_cuts(before, now, words, fx) == []
    assert cutcheck.changed_cuts({"job": "j1"}, now, words, {"items": []}) == []  # no keep


def test_changed_cuts_sees_words_inside_a_range_still_mostly_cut():
    # the baseline cut 2.0-6.0 (a long pause and "apalagi ya"); now only the words come back:
    # 0.7 s of a 4 s range is kept, so a range check (>= 50% kept) missed them
    words = _w(("apalagi", 4.0, 4.3), ("ya", 4.35, 4.6), ("oke", 6.2, 6.5))
    before = {"job": "j1", "keep": [[0.0, 2.0], [6.0, 9.0]]}
    now = {"job": "j1", "keep": [[0.0, 2.0], [3.95, 4.65], [6.0, 9.0]]}
    assert cutcheck.changed_cuts(before, now, words, {"items": []}) == [
        {"job": "j1", "src": [4.0, 4.6], "text": "apalagi ya", "words": 2}]


def test_new_cuts_lists_words_the_baseline_kept():
    words = _w(("mau", 1.0, 1.3), ("dan", 2.3, 2.6), ("ini", 3.0, 3.3))
    before = {"job": "j1", "keep": [[0.0, 20.0]]}
    now = {"job": "j1", "keep": [[0.0, 2.0], [2.9, 5.0]]}
    assert cutcheck.new_cuts(before, now, words, {"items": []}) == [
        {"job": "j1", "src": [2.3, 2.6], "text": "dan", "words": 1}]
    fx = {"items": [{"kind": "cut", "src": [2.2, 2.5]}]}
    assert cutcheck.new_cuts(before, now, words, fx) == []          # a hand fix touches it
    assert cutcheck.new_cuts({"job": "j1", "keep": [[0.0, 2.0], [2.9, 5.0]]}, now, words,
                             {"items": []}) == []                   # cut in both runs
    assert cutcheck.new_cuts({"job": "j1"}, now, words, {"items": []}) == []  # no keep


def test_run_reports_new_cut_against_baseline(tmp_path):
    words = _spec("mau beli yang lain.", 1.0) + [("dan", 2.3, 2.6, 0.9)] + _spec("ini dia.", 8.6)
    _job(tmp_path, "j1", words, {"drops": [], "rejected": []}, {"items": []})
    base = {"jobs": [{"job": "j1", "speech_cuts": [], "keep": [[0.0, 20.0]]}]}
    out = cutcheck.run(tmp_path, base)
    assert out["totals"]["new_cuts"] == 1 and out["totals"]["new_cut_words"] == 1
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
    base = {"jobs": [{"job": "j1", "keep": [[0.0, 2.25], [2.65, 20.0]]}]}
    out = cutcheck.run(tmp_path, base)
    assert out["totals"]["changed"] == 1 and out["totals"]["changed_words"] == 1
    assert out["changed"][0]["job"] == "j1" and out["changed"][0]["text"] == "dan"
    assert out["changed"][0]["fixed"] is True


def _unfixed(tmp_path, name, words, retakes):
    d = _job(tmp_path, name, words, retakes, {"items": []})
    (d / "fixes.json").unlink()
    return d


def test_all_replays_jobs_without_fixes_against_the_baseline(tmp_path):
    words = _spec("mau beli yang lain.", 1.0) + [("dan", 2.3, 2.6, 0.9)] + _spec("ini dia.", 2.9)
    _unfixed(tmp_path, "j2", words, {"drops": [], "rejected": []})
    _unfixed(tmp_path, "j3", words, None)                        # no retakes.json: not a job
    base = {"jobs": [{"job": "j2", "keep": [[0.0, 2.25], [2.65, 20.0]]}]}
    assert cutcheck.run(tmp_path, base)["jobs"] == []            # without --all: fixed jobs only
    out = cutcheck.run(tmp_path, base, all_jobs=True)
    assert [j["job"] for j in out["jobs"]] == ["j2"] and out["skipped"] == []
    assert out["totals"]["changed"] == 0                         # totals of fixed jobs
    assert out["totals"]["unfixed"] == {"jobs": 1, "changed": 1, "changed_words": 1,
                                        "new_cuts": 0, "new_cut_words": 0}
    assert out["changed"][0]["text"] == "dan" and out["changed"][0]["fixed"] is False


def test_script_mode_job_is_skipped_not_replayed(tmp_path):
    _job(tmp_path, "j1", _spec("mau beli.", 1.0), {"mode": "script", "drops": []}, {"items": []})
    out = cutcheck.run(tmp_path, None)
    assert out["jobs"] == [] and out["skipped"][0]["reason"].startswith("script mode")


def test_score_job_verdicts():
    rep = {"plan": {"drops": [{"start": 5.0, "end": 6.0, "kind": "retake"}]}, "words": [],
           "duration": 10.0, "keep": [[0.0, 2.0], [7.0, 10.0]]}
    fixes = {"items": [{"kind": "restore", "src": [3.0, 4.0], "text": "a"},    # wrong verdict
                       {"kind": "restore", "src": [5.0, 6.0], "text": "b"}]}   # no verdict
    vd = {"items": [
        {"src": [1.0, 1.5], "origin": "cut", "verdict": "right", "kind": "restart", "text": "x"},
        {"src": [8.0, 9.0], "origin": "cut", "verdict": "right", "kind": "retake", "text": "y"},
        {"src": [3.0, 4.0], "origin": "cut", "verdict": "wrong", "kind": "restart", "text": "a"},
        {"src": [8.0, 9.0], "origin": "cut", "verdict": "right", "kind": "review", "text": "r"},
        {"src": [8.5, 9.0], "origin": "unsure", "verdict": "right", "kind": "repeat", "text": "z"},
        {"src": [2.5, 3.0], "origin": "unsure", "verdict": "wrong", "kind": "retake"}]}
    s = cutcheck.score_job("j", rep, fixes, vd)
    assert [x["text"] for x in s["right_cuts_lost"]] == ["x", "y"]   # replay keeps them; not "r",
    # the AI review's cut is not part of the replay
    assert [x["text"] for x in s["unsure_confirmed"]] == ["z"] and s["unsure_left"] == 1
    assert s["by_kind"] == {"restart": {"right": 1, "wrong": 1}, "retake": {"right": 1, "wrong": 1},
                            "review": {"right": 1, "wrong": 0}}       # "b" counted via its rule


def test_run_scores_a_job_with_only_verdicts(tmp_path):
    d = _job(tmp_path, "j1", _spec("mau beli.", 1.0), {"drops": [], "rejected": []},
             {"items": []})
    (d / "fixes.json").unlink()
    (d / "verdicts.json").write_text(json.dumps({"items": [
        {"src": [1.0, 1.28], "origin": "cut", "verdict": "right", "kind": "retake"}]}))
    out = cutcheck.run(tmp_path, None)
    assert [j["job"] for j in out["jobs"]] == ["j1"]
    assert out["totals"]["right_cuts_lost"] == 1
    assert out["totals"]["by_kind"] == {"retake": {"right": 1, "wrong": 0, "share_right": 1.0}}
