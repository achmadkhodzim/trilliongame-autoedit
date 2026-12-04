from autoeditaff import wording
from autoeditaff.llm import LLMError
from autoeditaff.trim import all_words


def _tr(text, t0=0.0):
    words, t = [], t0
    for x in text.split():
        words.append({"w": x, "s": round(t, 2), "e": round(t + 0.25, 2)})
        t += 0.3
    return {"segments": [{"words": words}]}


TR = _tr("langsung beli dari kerennya aku di bawah dari Ocarin manggan dari sekarang.")
PRODUCT = "Octarine Blooming Banquet Parfum"


def _ask(fixes):
    def ask(cfg, system, user, schema):
        assert "8:Ocarin" in user and PRODUCT in user
        return {"fixes": fixes}
    return ask


def test_misheard_words_are_corrected_for_captions():
    plan = wording.propose(TR, PRODUCT, {}, ask=_ask([
        {"i": 3, "to": "keranjang", "why": "keranjang aku di bawah"},
        {"i": 8, "to": "Octarine", "why": "brand"},
        {"i": 11, "to": "sekarang", "why": "x"},          # unchanged: dropped
        {"i": 9, "to": "amankan", "why": "amankan dari sekarang"}]))
    assert [(f["from"], f["to"]) for f in plan["fixes"]] == [
        ("kerennya", "keranjang"), ("Ocarin", "Octarine"), ("manggan", "amankan")]
    text = " ".join(w["w"] for w in all_words(wording.apply(TR, plan)))
    assert text == ("langsung beli dari keranjang aku di bawah dari Octarine amankan dari "
                    "sekarang.")


def test_rewrites_that_do_not_sound_alike_are_rejected():
    fixes, rejected = wording.vet([{"i": 4, "to": "kalian", "why": "nicer"},
                                   {"i": 99, "to": "x", "why": ""},
                                   {"i": 0, "to": "ayo langsung saja beli", "why": ""}],
                                  all_words(TR), PRODUCT)
    assert fixes == [] and len(rejected) == 3


def test_sentence_punctuation_is_kept():
    fixes, _ = wording.vet([{"i": 11, "to": "sekarang juga", "why": ""}], all_words(TR), "")
    assert fixes[0]["to"] == "sekarang juga."


def test_a_plan_for_another_transcript_is_not_applied():
    plan = wording.propose(TR, PRODUCT, {}, ask=_ask([{"i": 8, "to": "Octarine", "why": ""}]))
    other = _tr("langsung beli dari kerennya aku di bawah dari Ocarin manggan dari sekarang.",
                t0=1.0)
    assert wording.apply(other, plan) == other


def test_llm_unavailable_leaves_the_words_alone():
    def boom(*a):
        raise LLMError("Not logged in")
    plan = wording.propose(TR, PRODUCT, {}, ask=boom)
    assert plan["fixes"] == [] and "Not logged in" in plan["note"]
    assert wording.apply(TR, plan) == TR
