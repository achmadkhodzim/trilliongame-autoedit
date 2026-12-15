"""Claude reads the whole cut script back, rules' cuts included (owner, 2026-12-15: the
script must make sense heard and read). It puts back what the script cannot do without and
names leftovers of an abandoned line."""

from autoeditaff import retakes
from autoeditaff.llm import LLMError

CLAUDE = "claude-cli:sonnet"


def say(line: str, step: float = 0.2) -> list[dict]:
    """Words 0.2 s long; "|1.5" is a pause of 1.5 s."""
    out, t = [], 0.0
    for x in line.split():
        if x.startswith("|"):
            t += float(x[1:])
            continue
        out.append({"w": x, "s": round(t, 3), "e": round(t + step - 0.02, 3), "p": 0.95})
        t += step
    return out


def tr(words: list[dict]) -> dict:
    return {"segments": [{"words": words}]}


def kept(words: list[dict], plan: dict) -> str:
    cuts = retakes.cut_intervals(plan, tr(words))
    return " ".join(w["w"] for w in words
                    if not any(a <= (w["s"] + w["e"]) / 2 <= b for a, b in cuts))


# IMG_6421: "Meet Me Inside, | ini tuh tipikal wangi... Salah. | ... | Ini tuh tipikal wangi
# white floral" -- the only time the product is named is in the try called off
NAMED = ("ini parfum dari HMNS. |1.0 Meet Me Inside, |0.6 ini tuh tipikal wangi |0.4 Salah. "
         "|1.5 Ini tuh tipikal wangi white floral, yang manis banget. |0.8 "
         "aku suka banget sama wanginya buat sehari hari.")


def asks(drop: list[dict], read: dict | Exception, seen: list | None = None):
    def chat(cfg, system, user, schema):
        props = schema["properties"]
        if "cut" in props:
            if seen is not None:
                seen.append(user)
            if isinstance(read, Exception):
                raise read
            return read, CLAUDE
        if "put_back" in props:
            return {"put_back": []}, CLAUDE
        return {"drop": drop}, CLAUDE
    return chat


def test_the_product_named_only_in_a_try_called_off_is_put_back(monkeypatch):
    words = say(NAMED)
    seen: list = []
    monkeypatch.setattr(retakes, "_chat", asks(
        [{"id": 1, "kind": "retake", "reason": "r"}, {"id": 2, "kind": "retake", "reason": "r"}],
        {"put_back": [1], "cut": []}, seen))
    plan = retakes.plan_rules(tr(words), "HMNS", {}, {"use_llm": True})
    assert "Meet Me Inside," in kept(words, plan)
    assert "Salah." not in kept(words, plan)
    assert "⟦1|" in seen[0] and "Meet Me Inside," in seen[0]


def test_claude_names_leftover_words_and_they_go(monkeypatch):
    words = say("jadi yang mau beli deodorant |0.6 jadi Bunda kalau misalnya soal |0.3 "
                "jadi Bunda mending belikan ini deh untuk suaminya.")
    monkeypatch.setattr(retakes, "_chat", asks(
        [{"id": 0, "kind": "false_start", "reason": "r"}],
        {"put_back": [], "cut": [{"clause": 1, "text": "jadi Bunda kalau misalnya soal",
                                  "reason": "menggantung"}]}))
    plan = retakes.plan_rules(tr(words), "X", {}, {"use_llm": True})
    assert kept(words, plan) == "jadi Bunda mending belikan ini deh untuk suaminya."


def test_words_claude_names_that_are_not_there_change_nothing(monkeypatch):
    words = say("ini serum yang bagus banget. |0.8 teksturnya ringan dan cepat meresap.")
    monkeypatch.setattr(retakes, "_chat", asks(
        [], {"put_back": [7], "cut": [{"clause": 0, "text": "tidak ada", "reason": "r"},
                                      {"clause": 9, "text": "ini", "reason": "r"}]}))
    plan = retakes.plan_rules(tr(words), "X", {}, {"use_llm": True})
    assert kept(words, plan) == " ".join(w["w"] for w in words)


def test_a_call_to_action_is_never_cut_by_the_read_back(monkeypatch):
    words = say("teksturnya ringan banget. |0.8 langsung checkout di keranjang kuning ya.")
    monkeypatch.setattr(retakes, "_chat", asks(
        [], {"put_back": [], "cut": [{"clause": 1, "text": "langsung checkout di keranjang "
                                      "kuning ya.", "reason": "r"}]}))
    plan = retakes.plan_rules(tr(words), "X", {}, {"use_llm": True})
    assert "checkout" in kept(words, plan)


def test_the_read_back_cuts_little(monkeypatch):
    words = say(" ".join(f"kalimat nomor {k} tentang produk ini. |0.8" for k in range(8)))
    lines = [{"clause": k, "text": f"kalimat nomor {k} tentang produk ini.", "reason": "r"}
             for k in range(8)]
    monkeypatch.setattr(retakes, "_chat", asks([], {"put_back": [], "cut": lines}))
    plan = retakes.plan_rules(tr(words), "X", {}, {"use_llm": True, "read_back_max_cut": 4.0})
    assert plan["read_back_all"]["cut"] == []


def test_a_saved_read_back_is_replayed_without_asking(monkeypatch):
    words = say(NAMED)
    monkeypatch.setattr(retakes, "_chat", lambda *a, **k: (_ for _ in ()).throw(AssertionError))
    first = retakes.plan_rules(tr(words), "HMNS", {}, {"use_llm": True},
                               llm_answer=[{"id": 1, "kind": "retake", "reason": "r"},
                                           {"id": 2, "kind": "retake", "reason": "r"}],
                               llm_by=CLAUDE, read_back_all={"put_back": [4, 5, 6], "cut": []})
    assert "Meet Me Inside," in kept(words, first)


def test_no_read_back_for_the_local_model_or_when_turned_off(monkeypatch):
    words = say(NAMED)
    seen: list = []
    monkeypatch.setattr(retakes, "_chat", lambda cfg, s, u, schema: (
        seen.append(u) or ({"drop": []}, "qwen3.5:9b")))
    retakes.plan_rules(tr(words), "X", {}, {"use_llm": True})
    monkeypatch.setattr(retakes, "_chat", asks([], {"put_back": [], "cut": []}, seen))
    retakes.plan_rules(tr(words), "X", {}, {"use_llm": True, "read_back": False})
    assert len(seen) == 1


def test_without_an_answer_the_cut_stays_as_planned(monkeypatch):
    words = say(NAMED)
    monkeypatch.setattr(retakes, "_chat", asks(
        [{"id": 1, "kind": "retake", "reason": "r"}], LLMError("Claude unavailable")))
    plan = retakes.plan_rules(tr(words), "X", {}, {"use_llm": True})
    assert "read_back_all" not in plan
    assert "Meet Me Inside," not in kept(words, plan)


def test_cut_check_replays_the_saved_read_back(tmp_path):
    import json

    from autoeditaff import cutcheck

    saved = {"drops": [], "rejected": [], "llm": CLAUDE, "read_back_all": {"put_back": [],
                                                                         "cut": [0]}}
    words = say("hmm ini serum yang bagus banget.")
    d = tmp_path / "j"
    d.mkdir()
    for name, data in (("transcript.json", tr(words)), ("retakes.json", saved),
                       ("probe.json", {"duration": 3.0, "has_audio": False})):
        (d / name).write_text(json.dumps(data), encoding="utf-8")
    from autoeditaff.config import load_template

    rep = cutcheck.replay_job(d, load_template(None))
    assert rep["keep"][0][0] > words[0]["s"]
