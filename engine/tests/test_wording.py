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


def _vet(text, fixes, product=""):
    """Vet {word: to} fixes against `text` (the word is found by its position)."""
    words = all_words(_tr(text))
    toks = [w["w"] for w in words]
    raw = [{"i": toks.index(frm), "to": to, "why": ""} for frm, to in fixes]
    return wording.vet(raw, words, product)


def _pairs(fixes):
    return [(f["from"], f["to"]) for f in fixes]


def test_numbers_are_never_changed_added_or_removed():
    text = "sudah mengandung 70 kali prebiotik diskon sepuluh persen dan tujuh puluh ribu"
    for frm, to in [("70", "10"),               # IMG_6337: a different number
                    ("70", "tujuh puluh"),      # same value, still rewrites the claim
                    ("sepuluh", "sepuluh ribu"),  # adds a number word
                    ("sepuluh", "sebelum"),     # removes one
                    ("kali", "tujuh kali"),     # adds one to a plain word
                    ("ribu", "ratus")]:          # changes a number word
        fixes, rejected = _vet(text, [(frm, to)])
        assert fixes == [] and rejected[0]["reason"] == "changes a number", (frm, to)


def test_a_fix_that_keeps_the_digits_passes():
    fixes, _ = _vet("serum RK2, buat kulit", [("RK2,", "K2,")])
    assert _pairs(fixes) == [("RK2,", "K2,")]


def test_common_words_are_not_turned_into_brands_or_other_words():
    cases = [("parfum dari Arcala yang Traventus", "dari", "Arkala",
              "Arkala Eau de Parfum"),                              # IMG_6264
             ("harga promo dari kalian yang aku mending", "yang", "kuning", ""),  # IMG_6265
             ("kalian harus coba parfum ini", "kalian", "keranjang", ""),  # no basket cue
             ("habis makan siang langsung pakai", "makan", "amankan", ""),  # no "dari sekarang"
             ("ini wangi banget sih", "banget", "bening", "")]
    for text, frm, to, product in cases:
        fixes, rejected = _vet(text, [(frm, to)], product)
        assert fixes == [] and rejected[0]["reason"] == "rewrites a common word", (frm, to)


def test_misheard_basket_is_kept():
    text = ("promo dari kerenya aku di bawah dari kalian yang aku mending dari klien yang aku "
            "dibawa dari kerajaan aku di bawah")
    pairs = [("kerenya", "keranjang"), ("kalian", "keranjang"), ("klien", "keranjang"),
             ("kerajaan", "keranjang")]
    fixes, rejected = _vet(text, pairs)
    assert rejected == [] and _pairs(fixes) == pairs


def test_misheard_amankan_before_dari_sekarang_is_kept():
    text = "harga promo makan dari sekarang lagi ada promo manggang dari sekarang"
    pairs = [("makan", "amankan"), ("manggang", "amankan")]
    fixes, rejected = _vet(text, pairs)
    assert rejected == [] and _pairs(fixes) == pairs


def test_brand_repairs_from_ordinary_words_are_kept():
    # not stop words, so only the sound/brand rule applies (Empower Stay -> Powerstay,
    # "cooling langsat" -> kuning langsat, "langsung belajar" -> belanja)
    text = ("pakai Melisil dari Ocarin cushion Makeover Empower Stay kulitnya cooling langsat "
            "langsung belajar dari sekarang")
    fixes, rejected = _vet(text, [("Melisil", "Melasyl"), ("Ocarin", "Octarine"),
                                  ("Empower", "Power"), ("cooling", "kuning"),
                                  ("belajar", "belanja")], PRODUCT)
    assert rejected == []
    assert len(fixes) == 5
