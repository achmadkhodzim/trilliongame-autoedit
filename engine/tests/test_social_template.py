from autoeditaff import social_rules as r
from autoeditaff import social_template as st


def test_rule_facts():
    f = st.rule_facts("HEURA Eau de Parfum Wanita 35ml", "")
    assert f == {"category": "parfum", "size": "35ml", "target": "wanita"}
    assert st.rule_facts("Wardah Lightening Serum 20 ml", "")["category"] == "serum"
    assert st.rule_facts("Botol Ajaib", "") == {"category": "", "size": "", "target": ""}


def test_spoken_benefits():
    b = st.spoken_benefits("wanginya awet banget, terus nggak lengket di kulit")
    assert "awet" in b and "nggak lengket" in b


def test_variety_changes_pattern():
    facts = {"category": "parfum", "size": "35ml", "target": "wanita"}
    bodies = {st.template_caption("tiktok", "HEURA EDP", facts, ["awet", "lembut"], v)["body"]
              for v in range(4)}
    assert len(bodies) == 4


def test_always_valid_even_with_nothing_known():
    for p in ("tiktok", "shopee"):
        c = st.template_caption(p, "Botol Ajaib", {"category": "", "size": "", "target": ""}, [], 7)
        assert c["source"] == "template" and r.check(c["body"], c["hashtags"], p) is None
        assert c["text"] == r.compose(c["body"], c["hashtags"])


def test_valid_for_every_variety_and_partial_facts():
    facts_list = [
        {"category": "serum", "size": "", "target": ""},
        {"category": "", "size": "20ml", "target": "pria"},
        {"category": "parfum", "size": "35ml", "target": "wanita"},
    ]
    for p in ("tiktok", "shopee"):
        for facts in facts_list:
            for benefits in ([], ["awet"], ["awet", "lembut"]):
                for v in range(8):
                    c = st.template_caption(p, "HEURA EDP", facts, benefits, v)
                    assert r.check(c["body"], c["hashtags"], p) is None
                    assert c["body"][0].isupper() and "  " not in c["body"]


def test_long_product_falls_back_and_stays_valid():
    none = {"category": "", "size": "", "target": ""}
    c = st.template_caption("tiktok", "Produk " * 40, none, [], 0)
    assert r.check(c["body"], c["hashtags"], "tiktok") is None


def test_unsafe_product_text_never_reaches_the_body():
    none = {"category": "", "size": "", "target": ""}
    cases = [("shopee", "https://shopee.co.id/x-i.1.2"), ("shopee", "TikTok Edition"),
             ("tiktok", "Serum Shopee Glow"), ("tiktok", ""), ("shopee", "   ")]
    for p, product in cases:
        for facts in (none, {"category": "serum", "size": "20ml", "target": "pria"}):
            for v in range(4):
                c = st.template_caption(p, product, facts, ["awet", "lembut"], v)
                assert r.check(c["body"], c["hashtags"], p) is None
