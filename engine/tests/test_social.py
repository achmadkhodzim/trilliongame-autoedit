import json

from autoeditaff import social_rules as rules
from autoeditaff.llm import LLMError
from autoeditaff.social import ANGLES, SOCIAL_PROMPT_VERSION, make_social

PRODUCT = {"name": "Parfum Heura 35ml wanita", "title": "Heura EDP Wanita 35ml",
           "cover_title": "Heura"}
SPOKEN = "parfum ini wanginya awet banget, aku suka sekali dan ringan dipakai"
CFG = {"model": "sonnet", "timeout": 60}
BOTH = ["tiktok", "shopee"]


def cap(body="Parfum wanita wangi awet buat harian", tags=None, uses=None):
    return {"body": body,
            "hashtags": tags or ["#parfumwanita", "#parfumlokal", "#wangiawet", "#harian"],
            "uses_benefits": uses or []}


def answer(tiktok=None, shopee=None, benefits=None):
    return {"facts": {"category": "parfum", "variant": "", "size": "35ml",
                      "target": "wanita", "search_keyword": "parfum wanita tahan lama"},
            "benefits": benefits if benefits is not None
            else [{"text": "wangi awet", "said": "wanginya awet banget"}],
            "angle": "situasi pakai",
            "captions": {"tiktok": tiktok or cap(), "shopee": shopee or cap("Parfum wanita 35ml")}}


class Fake:
    def __init__(self, *answers):
        self.answers, self.calls = list(answers), []

    def __call__(self, cfg, system, user, schema):
        self.calls.append((system, user, schema))
        a = self.answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return a


def run(chat, **kw):
    args = {"product": PRODUCT, "spoken": SPOKEN, "variety": 0, "siblings": [], "cfg": CFG,
            "platforms": BOTH, "mode": "ai", "chat": chat}
    args.update(kw)
    return make_social(**args)


def test_ai_caption_passes_guards():
    r = run(Fake(answer(tiktok=cap("Cek link di bio! Parfum wanita wangi awet"))))
    assert r["model"] == "sonnet" and r["prompt_version"] == SOCIAL_PROMPT_VERSION
    assert r["mode"] == "ai" and r["error"] is None
    for p in BOTH:
        c = r["platforms"][p]
        assert c["source"] == "ai"
        lines = c["text"].splitlines()
        assert lines[-2] == rules.CTA and lines[-1].split() == c["hashtags"]
        assert not any("racun" in t for t in c["hashtags"])
        assert rules.check(c["body"], c["hashtags"], p) is None
    assert rules.PLATFORM_TAG["tiktok"] in r["platforms"]["tiktok"]["hashtags"]
    assert len(r["platforms"]["shopee"]["text"]) <= 150
    assert "link" not in r["platforms"]["tiktok"]["body"].lower()
    assert r["benefits"] == [{"text": "wangi awet", "said": "wanginya awet banget"}]
    assert r["facts"]["category"] == "parfum"


def test_ai_failure_falls_back_to_template():
    r = run(Fake(LLMError("down")))
    assert r["mode"] == "ai" and r["error"] is None
    assert {r["platforms"][p]["source"] for p in BOTH} == {"template"}


def test_malformed_answer_falls_back_to_template():
    r = run(Fake({"unexpected": 1}))
    assert {r["platforms"][p]["source"] for p in BOTH} == {"template"}
    r = run(Fake(KeyError("x")))
    assert {r["platforms"][p]["source"] for p in BOTH} == {"template"}


def test_bad_answer_falls_back_per_platform():
    r = run(Fake(answer(tiktok=cap("Beli di https://shope.ee/x sekarang"))))
    assert r["platforms"]["tiktok"]["source"] == "template"
    assert r["platforms"]["shopee"]["source"] == "ai"
    assert rules.check(r["platforms"]["tiktok"]["body"], r["platforms"]["tiktok"]["hashtags"],
                       "tiktok") is None


def test_other_platform_name_falls_back():
    r = run(Fake(answer(tiktok=cap("Parfum wanita, lebih murah di Shopee"))))
    assert r["platforms"]["tiktok"]["source"] == "template"


def test_too_long_shortened_once():
    chat = Fake(answer(tiktok=cap("a" * 180)), {"captions": {"tiktok": {"body": "b" * 120}}})
    r = run(chat)
    assert r["platforms"]["tiktok"]["source"] == "ai"
    assert r["platforms"]["tiktok"]["body"] == "b" * 120
    assert len(chat.calls) == 2


def test_too_long_still_long_goes_to_template():
    chat = Fake(answer(tiktok=cap("a" * 180)), {"captions": {"tiktok": {"body": "b" * 170}}})
    r = run(chat)
    assert r["platforms"]["tiktok"]["source"] == "template"
    assert r["platforms"]["shopee"]["source"] == "ai"
    assert len(chat.calls) == 2


def test_both_long_share_one_shorten_call():
    chat = Fake(answer(tiktok=cap("a" * 180), shopee=cap("c" * 230)),
                {"captions": {"tiktok": {"body": "b" * 100}, "shopee": {"body": "d" * 60}}})
    r = run(chat)
    assert len(chat.calls) == 2
    assert {r["platforms"][p]["source"] for p in BOTH} == {"ai"}


def test_unspoken_benefit_drops_caption():
    benefits = [{"text": "tahan 12 jam", "said": "tahan 12 jam"}]
    r = run(Fake(answer(tiktok=cap("Parfum tahan 12 jam", uses=[0]),
                        shopee=cap("Parfum wanita 35ml", uses=[]), benefits=benefits)))
    assert r["platforms"]["tiktok"]["source"] == "template"
    assert r["platforms"]["shopee"]["source"] == "ai"
    assert all(b["text"] != "tahan 12 jam" for b in r["benefits"])
    assert "12" not in r["platforms"]["tiktok"]["body"]


def test_template_mode_makes_no_call():
    def boom(*a):
        raise AssertionError("called")

    r = run(boom, mode="template")
    assert r["mode"] == "template" and r["error"] is None
    assert {r["platforms"][p]["source"] for p in BOTH} == {"template"}


def test_variety_picks_angle_and_siblings_are_sent():
    chat = Fake(answer())
    run(chat, variety=8, siblings=["Caption lain satu", "Caption lain dua"])
    user = chat.calls[0][1]
    assert ANGLES[8 % len(ANGLES)] in user
    assert "Caption lain satu" in user and "Caption lain dua" in user
    assert PRODUCT["name"] in user and SPOKEN in user


def test_only_requested_platforms():
    chat = Fake({**answer(), "captions": {"tiktok": cap()}})
    r = run(chat, platforms=["tiktok"])
    assert list(r["platforms"]) == ["tiktok"]
    assert list(chat.calls[0][2]["properties"]["captions"]["properties"]) == ["tiktok"]


def test_ai_log_line_written(tmp_path):
    log = tmp_path / "logs" / "social_ai.jsonl"
    run(Fake(answer()), log_path=log)
    lines = log.read_text(encoding="utf-8").splitlines()
    assert len(lines) == 1
    entry = json.loads(lines[0])
    assert {"product", "facts", "benefits", "angle", "model", "prompt_version",
            "captions"} <= set(entry)
    assert entry["model"] == "sonnet" and entry["product"]["name"] == PRODUCT["name"]


def test_no_log_line_when_ai_failed(tmp_path):
    log = tmp_path / "social_ai.jsonl"
    run(Fake(LLMError("down")), log_path=log)
    assert not log.exists()


UNSAID_TIKTOK = "Parfum wanita tahan 12 jam, wanginya enak banget"
UNSAID_SHOPEE = "Parfum 24 jam diskon 50%"


def test_unsaid_numbers_in_ai_caption_fall_back_to_template():
    r = run(Fake(answer(tiktok=cap(UNSAID_TIKTOK, uses=[0]), shopee=cap(UNSAID_SHOPEE))))
    assert r["platforms"]["tiktok"]["source"] == "template"
    assert r["platforms"]["shopee"]["source"] == "template"


def test_numbers_that_were_spoken_stay_ai():
    spoken = SPOKEN + ", tahan 12 jam, diskon 50% cuma 24 jam"
    r = run(Fake(answer(tiktok=cap(UNSAID_TIKTOK), shopee=cap(UNSAID_SHOPEE))), spoken=spoken)
    assert {r["platforms"][p]["source"] for p in BOTH} == {"ai"}


def test_number_only_in_the_product_name_is_allowed():
    r = run(Fake(answer(tiktok=cap("Parfum Heura 35ml wangi awet"))))
    assert r["platforms"]["tiktok"]["source"] == "ai"


def test_benefit_with_unsaid_number_is_dropped():
    r = run(Fake(answer(benefits=[{"text": "tahan 12 jam", "said": "wanginya awet"}])))
    assert r["benefits"] == []


def test_shortened_body_with_unsaid_number_goes_to_template():
    chat = Fake(answer(tiktok=cap("a" * 180)), {"captions": {"tiktok": {"body": "Tahan 12 jam"}}})
    assert run(chat)["platforms"]["tiktok"]["source"] == "template"
