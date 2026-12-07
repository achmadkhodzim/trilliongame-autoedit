# Cut Rules From Hand Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measure the cut rules against the user's hand fixes with a replay check, then fix the rules that cut words the user keeps putting back.

**Architecture:** A new pure-ish module `engine/autoeditaff/cutcheck.py` replays the rule part of the cut (retakes rules with the LLM's saved answer, then `trim.plan_trim`) per job and scores the result against `fixes.json`; `autoeditaff cut-check` runs it over `MEDIA_ROOT/work` and writes JSON. Each rule fix in `retakes.py` / `trim.py` gets a unit test on synthetic words and is checked with `cut-check` against a saved baseline.

**Tech Stack:** Python 3.12, uv, pytest, ruff. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-07-cut-rules-from-fixes-design.md`

## Global Constraints

- Never Read media files; the check only touches audio through `media.detect_silences` / `media.audio_levels`, and only JSON is read back.
- Resolve the work dir via `get_settings().media_root / "work"`, never a hardcoded path.
- New numbers go in `engine/autoeditaff/templates/default.yaml` with a comment; code reads them with `cfg.get(key, default)` so old templates still load.
- Commit only this plan's files (`git add <paths>`, never `git add -A`); other sessions share the checkout. End commit messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- After every task: `cd engine; uv run pytest -q; uv run ruff check autoeditaff tests` both clean.
- No per-job special cases in rules (no job ids, no product names in code).
- Run commands from `engine/` in PowerShell.

## Review Focus

- A job dir missing `retakes.json`, `transcript.json` or `probe.json` (old or failed job): skipped with a reason in the output, the run goes on. Test in Task 2.
- `fixes.json` holding only caption / `hook_off` items, or note-made restores without `"by"`: caption/hook items ignored, note restores scored like timeline ones. Test in Task 2.
- A baseline saved before a job existed (job in "now" but not in baseline): no changed cuts reported for it, no crash. Test in Task 2.
- `restarts()` where the shared opening runs to the last word (index past the end). Test in Task 4.
- Dangling-clause check on the last clauses of a take (fewer than 3 clauses after it). Test in Task 3.

---

### Task 1: `plan_rules` can take the LLM's saved answer

**Files:**
- Modify: `engine/autoeditaff/retakes.py` (`plan_rules`, around lines 273-301)
- Test: `engine/tests/test_retakes.py`

**Interfaces:**
- Produces: `plan_rules(transcript: dict, product: str, llm_cfg: dict, cfg: dict, llm_answer: list[dict[str, Any]] | None = None) -> dict`. When `llm_answer` is not None it is used as the LLM's `drop` list (items `{id, kind, reason}`) and `_chat` is not called; `result["llm"] = "replay"`. Everything after (evidence filter, max share, rules) is unchanged.

- [ ] **Step 1: Write the failing test**

```python
def test_plan_rules_uses_a_saved_llm_answer_without_asking(monkeypatch):
    from autoeditaff import retakes

    monkeypatch.setattr(retakes, "_chat", lambda *a, **k: (_ for _ in ()).throw(AssertionError))
    words = _w(_spec("eh salah ulang ya.", 1.0) + _spec("ini serum yang bagus banget.", 3.0))
    plan = retakes.plan_rules(_tr(words), "X", {}, {"use_llm": True},
                              llm_answer=[{"id": 0, "kind": "blooper", "reason": "r"}])
    assert [d["text"] for d in plan["drops"]] == ["eh salah ulang ya."]
    assert plan["llm"] == "replay"
```

- [ ] **Step 2: Run it, expect FAIL** (`TypeError: unexpected keyword argument 'llm_answer'`)

Run: `uv run pytest tests/test_retakes.py::test_plan_rules_uses_a_saved_llm_answer_without_asking -q`

- [ ] **Step 3: Add the `llm_answer` parameter to `plan_rules`**

- [ ] **Step 4: Run `uv run pytest tests/test_retakes.py -q`, expect PASS**

- [ ] **Step 5: Commit** — `git add engine/autoeditaff/retakes.py engine/tests/test_retakes.py`, message `retakes: plan_rules can replay a saved LLM answer`

---

### Task 2: Replay check `cutcheck.py` + `autoeditaff cut-check`, and the baseline

**Files:**
- Create: `engine/autoeditaff/cutcheck.py`
- Modify: `engine/autoeditaff/cli.py` (new subparser `cut-check` next to `compare`, dispatch before the other commands)
- Test: `engine/tests/test_cutcheck.py`
- Modify: `CLAUDE.md` Commands block, one line: `uv run autoeditaff cut-check [--save-baseline]   # replay cut rules vs your hand fixes -> MEDIA_ROOT/cut_check.json`

**Interfaces:**
- Consumes: `retakes.plan_rules(..., llm_answer=...)` (Task 1), `retakes.cut_intervals`, `trim.plan_trim`, `trim.all_words`, `media.detect_silences`, `media.audio_levels`, `config.load_template`.
- Produces (all in `cutcheck.py`):
  - `saved_llm_answer(saved: dict) -> list[dict]` — drops whose `reason` does not start with `"rule:"` as `{id, kind, reason}`, plus every `saved["rejected"]` item as `{id, kind, reason: ""}`.
  - `replay_job(job_dir: Path, tpl: dict) -> dict` — `{"plan": dict, "keep": list[list[float]], "words": list[dict], "duration": float}`. Steps: transcript → `plan_rules(tr, "", {}, {**tpl["retakes"], "use_llm": True}, llm_answer=saved_llm_answer(retakes.json))` → `cut_intervals` → silences/levels from `audio16k.wav` only when `probe["has_audio"]` and the wav exists (else `[]` / `None`) → `plan_trim(..., drops, levels=levels)` with **no** fixes and no keeps. Raises `FileNotFoundError` naming the missing JSON.
  - `speech_cuts(keep: list, words: list[dict], duration: float) -> list[dict]` — gaps of `keep` inside `[0, duration]` that hold at least one word midpoint: `{"src": [s, e], "text": str}`.
  - `why_cut(plan: dict, words: list[dict], src: list[float]) -> str` — first match by overlap: `"retake:<kind>: <reason>"` for a clause drop, `"restart"`, `"stutter"`, `"word_drop"`, else `"trim"`.
  - `score_job(name: str, rep: dict, fixes: dict) -> dict` — `{"job", "restores", "restores_still_cut": [{"src","text","why"}], "cuts", "cuts_still_kept": [{"src","text"}], "speech_cuts": [...]}`. A fix item counts when it has `src` and `kind` in `("restore", "cut")`, whatever its `by`. "Still cut" = at least half of the range is outside `keep`; "still kept" = at least half inside.
  - `changed_cuts(before: dict, now: dict, fixes: dict) -> list[dict]` — speech cuts in `before["speech_cuts"]` that are now at least half kept and overlap no hand restore/cut of that job: `{"job","src","text"}`.
  - `run(work_root: Path, baseline: dict | None) -> dict` — every dir with `fixes.json`, template from its `job.json` `template` via `load_template`; `{"jobs": [...], "skipped": [{"job","reason"}], "totals": {"restores","restores_still_cut","cuts","cuts_still_kept","changed"}, "changed": [...]}`.
  - CLI: `autoeditaff cut-check [--save-baseline]` writes `MEDIA_ROOT/cut_check.json`; with `--save-baseline` also `MEDIA_ROOT/cut_check.baseline.json`; otherwise loads that baseline if present for `changed`. Prints `totals` plus each `restores_still_cut` line as `job  m:ss  why  | text` (one line each).

- [ ] **Step 1: Write the failing tests** in `engine/tests/test_cutcheck.py` (copy the `_spec` / `_w` / `_tr` helpers from `test_retakes.py`; words are `(w, s, e, p)`). Build job dirs in `tmp_path` with a helper `_job(tmp_path, name, words, retakes, fixes)` writing `transcript.json` (`{"segments":[{"words":...}], "aligned": True}`), `retakes.json`, `probe.json` (`{"duration": 20.0, "has_audio": False}`), `job.json` (`{"template": None}`), `fixes.json`.

```python
def test_restore_still_cut_is_reported_with_its_rule(tmp_path):
    # "dan" dangles before a 6 s pause; the user put it back (a note-made item: no "by")
    words = _spec("mau beli yang lain.", 1.0) + [("dan", 2.3, 2.6, 0.9)] + _spec("ini dia.", 8.6)
    _job(tmp_path, "j1", words, {"drops": [], "rejected": []},
         {"items": [{"kind": "restore", "src": [2.3, 2.6], "text": "dan"}]})
    out = cutcheck.run(tmp_path, None)
    j = out["jobs"][0]
    assert out["totals"]["restores_still_cut"] == 1
    assert j["restores_still_cut"][0]["why"].startswith("retake:false_start")

def test_caption_and_hook_items_are_not_scored(tmp_path): ...
    # fixes with {"kind":"caption",...} and {"kind":"hook_off","src":None}: totals restores == cuts == 0

def test_job_missing_retakes_is_skipped(tmp_path): ...
    # no retakes.json: out["skipped"] == [{"job": "j1", "reason": <mentions "retakes.json">}], jobs == []

def test_changed_cuts_lists_a_cut_the_new_rules_keep(): ...
    # before speech_cuts [{"src":[2.3,2.6],"text":"dan"}], now keep covers 0-20, fixes empty -> one item
    # same with a hand restore on [2.3,2.6] -> []

def test_job_missing_from_baseline_has_no_changed_cuts(tmp_path): ...
    # run(tmp_path, {"jobs": []}) -> totals["changed"] == 0
```

- [ ] **Step 2: Run `uv run pytest tests/test_cutcheck.py -q`, expect FAIL** (module missing)
- [ ] **Step 3: Implement `cutcheck.py` per the Interfaces block, then the `cut-check` subcommand in `cli.py`**
- [ ] **Step 4: Run `uv run pytest tests/test_cutcheck.py -q`, expect PASS**
- [ ] **Step 5: Save the baseline on the real jobs**

Run: `uv run autoeditaff cut-check --save-baseline`
Expected: 23 jobs scored (or skipped with reasons), `restores` ≈ 48, `cuts` ≈ 12. Write the totals into the commit message. If `restores_still_cut` is far below ~35, the replay is not reproducing the old cut: stop and report before going on.

- [ ] **Step 6: Commit** — `git add engine/autoeditaff/cutcheck.py engine/autoeditaff/cli.py engine/tests/test_cutcheck.py CLAUDE.md`, message `engine: cut-check replays the cut rules against hand fixes` + baseline totals.

---

### Task 3: Dangling words are dropped only when they are retried

**Files:**
- Modify: `engine/autoeditaff/retakes.py` (the `false_start` branch in `plan_rules`, ~line 391)
- Test: `engine/tests/test_retakes.py`

**Interfaces:**
- Produces: `_retried(c: dict, later: list[dict]) -> bool` — True when the clause has no content words (only `_STOP` words, e.g. "dan"), or when one of its content words (`_content`) is among the content words of `later` (the next `cfg.get("dangling_look", 3)` clauses).

Rule after the change: a ≤2-word standalone clause before a gap ≥ `dangling_gap` is a false start only if its text does **not** end with `","` **and** `_retried(...)`.

- [ ] **Step 1: Write the failing tests**

```python
def test_list_items_said_while_showing_are_not_false_starts():
    # IMG_6395: "01," ... pause showing the shade ... next line, never said again
    spec = (_spec("ini shade nomor", 30.0) + [("01,", 39.8, 40.7, 0.9)]
            + _spec("warnanya natural banget.", 44.0) + [("02,", 50.0, 51.0, 0.9)]
            + _spec("ini lebih terang.", 54.0))
    assert "01," in _kept(spec) and "02," in _kept(spec)

def test_unretried_words_before_a_pause_stay():
    spec = _spec("ini warnanya", 10.0) + _spec("yang bold", 12.0) + _spec("cocok buat pesta.", 15.5)
    assert "yang bold" in _kept(spec)

def test_retried_dangling_words_are_still_dropped():
    spec = _spec("teksturnya tuh.", 10.0) + _spec("ringan banget", 11.5) + _spec("teksturnya ringan banget.", 14.5)
    assert _kept(spec).count("ringan") == 1

def test_dangling_check_near_the_end_of_the_take():
    # the last clause before the end has only one clause after it
    spec = _spec("terima kasih.", 10.0) + _spec("sampai jumpa", 11.5) + _spec("ya.", 14.5)
    assert "sampai jumpa" in _kept(spec)
```

The existing `test_clause_split_by_length_is_not_a_dangling_false_start` ("dan" still dropped) must keep passing.

- [ ] **Step 2: Run, expect the first two and the last to FAIL**
- [ ] **Step 3: Implement `_retried` and the new condition; add `dangling_look: 3` under `retakes:` in `default.yaml`**
- [ ] **Step 4: Run `uv run pytest -q`, expect PASS**
- [ ] **Step 5: Run `uv run autoeditaff cut-check`.** Expected: `restores_still_cut` drops by roughly 10-12 vs the baseline. Every item in `changed` goes into the commit message (job, time, text) for the user to listen to later.
- [ ] **Step 6: Commit** `retakes.py`, `default.yaml`, `test_retakes.py` — `retakes: dangling words stay unless retried` + cut-check totals.

---

### Task 4: `restarts()` stops flagging deliberate repeats

**Files:**
- Modify: `engine/autoeditaff/retakes.py` (`restarts`, lines 108-147)
- Test: `engine/tests/test_retakes.py`

**Interfaces:**
- Produces: `restarts(words, window=10, min_p=0.3, pause=0.7, mumble_p=0.15) -> list[dict]` (same output shape).

Two changes:
1. Continuations are compared **after the full shared opening**: `m` = number of equal normalized words from `i` and `j` (at least 2, stop at `j` and at the end of `words`); `after1 = norm[i+m : min(j, i+m+3)]`, `after2 = norm[j+m : j+m+3]`. For spans > 4 words the restart needs `after1 & after2`; the `mumbled_span` override counts only words with `p < mumble_p`.
2. The "repeated opening is mumbled" extension (`mumbled`) uses `mumble_p` too. `min_p` stays in the signature for callers but no longer decides either case.

`mumble_p` = 0.15 is a GUESS between the real mumble in `BLOOPER` ("kalian" p=0.06) and brand/ingredient names whisper is unsure of ("WARDAH" 0.25, "Silk" 0.27). Add `mumble_p: 0.15` under `retakes:` in `default.yaml` and pass it from `plan_rules` (`restarts(words, mumble_p=cfg.get("mumble_p", 0.15))`).

- [ ] **Step 1: Write the failing tests**

```python
def test_definition_that_reuses_the_name_is_not_a_restart():
    # IMG_6348: "serum spray dari WARDAH ini adalah serum spray yang amat banget dipake ..."
    spec = [("serum", 1.5, 1.8, .85), ("spray", 1.8, 2.1, .99), ("dari", 2.1, 2.3, .95),
            ("WARDAH", 2.3, 2.7, .25), ("ini", 2.7, 3.0, .96), ("adalah", 3.0, 3.3, .91),
            ("serum", 3.3, 3.6, .95), ("spray", 3.6, 3.9, .93), ("yang", 3.9, 4.2, .98),
            ("amat", 4.2, 4.5, .99), ("banget", 4.5, 4.9, .95)]
    assert restarts(_w(spec)) == []

def test_comparison_that_names_the_thing_twice_is_not_a_restart():
    # IMG_6305: "bahan pencerah alami yang jauh lebih powerful dibandingkan dengan bahan pencerah alami lainnya."
    words = _w(_spec("bahan pencerah alami yang jauh lebih powerful dibandingkan dengan "
                     "bahan pencerah alami lainnya.", 28.3, step=0.4))
    assert restarts(words) == []

def test_unsure_ingredient_name_does_not_extend_a_restart_into_the_good_take():
    # IMG_6336: "Silk protein dan juga | Silk(p .27) protein dan juga amino acid"
    spec = [("Silk", 31.0, 31.4, .9), ("protein", 31.4, 31.9, .9), ("dan", 32.0, 32.2, .9),
            ("juga", 32.2, 32.5, .9), ("Silk", 35.1, 35.3, .27), ("protein", 35.3, 35.75, .99),
            ("dan", 35.8, 36.0, .89), ("juga", 36.0, 36.2, 1.0), ("amino", 36.2, 36.7, .48),
            ("acid", 36.7, 37.0, .98)]
    for r in restarts(_w(spec)):
        assert r["i1"] < 4                              # the second "Silk protein" stays

def test_shared_opening_running_to_the_last_word():
    words = _w(_spec("kalian bisa cium kalian bisa", 1.0))
    restarts(words)                                     # no IndexError
```

`BLOOPER` tests (mumbled "kalian" p=0.06) and `test_clean_restart_keeps_repeated_prefix` must keep passing.

- [ ] **Step 2: Run, expect the first three to FAIL**
- [ ] **Step 3: Implement the two changes**
- [ ] **Step 4: Run `uv run pytest -q`, expect PASS**
- [ ] **Step 5: Run `uv run autoeditaff cut-check`.** Expected: fewer `restores_still_cut` with `why == "restart"` (baseline ~12). Record `changed` items in the commit message.
- [ ] **Step 6: Commit** `retakes.py`, `default.yaml`, `test_retakes.py` — `retakes: restarts compare what follows the whole shared opening` + totals.

---

### Task 5: "salah", "maaf", "lupa" are bloopers only on their own

**Files:**
- Modify: `engine/autoeditaff/retakes.py` (`_BLOOPER` and its two uses in `plan_rules`)
- Test: `engine/tests/test_retakes.py`

**Interfaces:**
- Produces: `_SOFT_BLOOPER = re.compile(r"\b(salah|maaf|lupa)\b", re.I)` (those three words leave `_BLOOPER`) and `_is_blooper(text: str) -> bool` = `_BLOOPER.search(text) or (_SOFT_BLOOPER.search(text) and len(text.split()) <= 3)`. `plan_rules` uses `_is_blooper` for the evidence filter and the blooper rule. `script_cut` keeps getting `_BLOOPER` (script mode is not used; its candidates just lose the soft words).

- [ ] **Step 1: Write the failing tests**

```python
def test_salah_inside_a_sentence_is_not_a_blooper():
    # IMG_6351: "tapi jangan salah pilih ya,"
    spec = _spec("ini ada dua varian.", 15.0) + _spec("tapi jangan salah pilih ya,", 18.0) + _spec("yang oily pilih yang hijau.", 20.0)
    assert "salah pilih" in _kept(spec)

def test_salah_on_its_own_is_still_a_blooper():
    spec = _spec("ini serumnya bikin glowing.", 1.0) + _spec("eh salah.", 3.0) + _spec("ini serumnya bikin cerah.", 4.0)
    assert "salah" not in _kept(spec)
    spec = _spec("ini serumnya bikin glowing.", 1.0) + _spec("aduh lupa.", 3.0) + _spec("ini serumnya bikin cerah.", 4.0)
    assert "lupa" not in _kept(spec)
```

- [ ] **Step 2: Run, expect the first to FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run `uv run pytest -q`, expect PASS**
- [ ] **Step 5: Run `uv run autoeditaff cut-check`;** record totals and `changed`.
- [ ] **Step 6: Commit** — `retakes: salah/maaf/lupa count as bloopers only on their own`

---

### Task 6: More air after speech than before it

**Files:**
- Modify: `engine/autoeditaff/trim.py` (`plan_trim`, the padding loop at ~line 319 and the `tail` at ~line 340)
- Modify: `engine/autoeditaff/templates/default.yaml` (`trim:`)
- Test: `engine/tests/test_cut_edges.py`

**Interfaces:**
- Produces: config key `trim.end_pad` (default when missing: `pad`). The end of every kept piece and the take's tail use `end_pad`; the start keeps `pad`.

- [ ] **Step 1: Write the failing test**

```python
def test_kept_piece_ends_with_end_pad_of_air():
    # one word 1.0-1.5, silence 1.5-4.0, word 4.0-4.5; no audio levels
    cfg = {**TRIM_CFG, "pad": 0.12, "end_pad": 0.3}
    plan = plan_trim(_tr2([("satu", 1.0, 1.5), ("dua.", 4.0, 4.5)]), [(1.5, 4.0)], 6.0, cfg)
    assert plan["keep"][0][1] == pytest.approx(1.8)
    assert plan["keep"][1][0] == pytest.approx(3.88)
```

(Use the module's existing trim-config / transcript helpers if it has them; otherwise define `TRIM_CFG` from `load_template()["trim"]` with `enabled: True`.)

- [ ] **Step 2: Run, expect FAIL**
- [ ] **Step 3: Implement; add `end_pad: 0.25   # air kept after speech (GUESS, tuned with cut-check)` under `trim:`**
- [ ] **Step 4: Run `uv run pytest -q`, expect PASS**
- [ ] **Step 5: Tune with `uv run autoeditaff cut-check`:** try `end_pad` 0.2 / 0.25 / 0.35 (edit the yaml, rerun). Pick the smallest value that brings back most `why == "trim"` put-backs without adding `changed` items; note the three totals in the commit message.
- [ ] **Step 6: Commit** `trim.py`, `default.yaml`, `test_cut_edges.py` — `trim: more air after speech (end_pad)` + the tuning numbers.

---

### Task 7: The leftovers (img-6315 opening, the take's last word) and the report

**Files:**
- Modify: `engine/autoeditaff/retakes.py` and/or `engine/autoeditaff/trim.py` only where a leftover has a clear rule cause
- Test: `engine/tests/test_retakes.py` / `engine/tests/test_cut_edges.py`

- [ ] **Step 1: Run `uv run autoeditaff cut-check`** and list what is still in `restores_still_cut`. For img-6315 (put-back 0.724-12.6, `rule: same opening tried again`) and img-6264 (last word "sekarang", 74.28-74.7), print the clauses / words around the range with a short `uv run python -c` that reads only `transcript.json` / `retakes.json` (no more than ~30 words of output each).
- [ ] **Step 2: For each leftover with a rule cause, write a failing test** that rebuilds that word sequence with `_spec`/`_w` (times rounded, text as transcribed) and asserts the put-back words stay in `_kept(...)`; keep the existing `reopenings` tests (`test_repeated_opening_drops_every_earlier_attempt`, `test_same_opening_far_apart_is_not_a_retake`, the two IMG_6327 tests) passing.
- [ ] **Step 3: Fix the rule, narrowest change that passes; run `uv run pytest -q`**
- [ ] **Step 4: Run `uv run autoeditaff cut-check`** and compare with the baseline.
- [ ] **Step 5: Commit** — `retakes: <what>` + totals.
- [ ] **Step 6: Report to the user (Indonesian):** baseline vs final `restores_still_cut` and `cuts_still_kept`, which leftovers stay and why (LLM one-word drops, missed retakes), and the full `changed` list (job, m:ss, text) so they can listen to each in the timeline before the new rules are trusted. Old jobs keep their cut until re-run.
