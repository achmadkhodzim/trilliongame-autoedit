from autoeditaff import titles

HEURA_WBH = (
    "Exclusive Launch HEURA Way Back Home Extrait de Parfum Aroma White Floral Tuberose "
    "Vanilla Perfume Minyak Wangi Unisex Pria Wanita Tahan Lama"
)
TUMBLER = (
    "Tumbler Stainless 1 Liter Termos Air Panas Dingin Tahan 24 Jam Anti Bocor Free Sedotan "
    "Botol Minum Kekinian"
)
RAK = "Rak Piring Stainless 2 Susun Serbaguna Dapur Anti Karat Murah COD"


def test_abbreviations_only_for_known_ones():
    assert titles.abbreviate("Eau de Parfum") == "EDP"
    assert titles.abbreviate("eau de toilette") == "EDT"
    assert titles.abbreviate("1 Liter") == "1L"
    assert titles.abbreviate("500 ml") == "500ML"
    assert titles.abbreviate("Extrait de Parfum") == "Extrait de Parfum"


def test_compose_brand_and_product_name():
    parts = {
        "brand": "HEURA",
        "product_name": "Way Back Home",
        "product_type": "Extrait de Parfum",
        "key_spec": "",
    }
    assert titles.compose(parts, [HEURA_WBH]) == "HEURA WAY BACK HOME"


def test_compose_adds_known_type_abbreviation_when_it_fits():
    parts = {
        "brand": "HMNS",
        "product_name": "Orgasm",
        "product_type": "Eau de Parfum",
        "key_spec": "",
    }
    assert (
        titles.compose(parts, ["HMNS Orgasm Eau de Parfum 100ml Parfum Pria Wanita"])
        == "HMNS ORGASM EDP"
    )


def test_compose_without_brand_uses_type_and_spec():
    parts = {"brand": "", "product_name": "", "product_type": "Tumbler", "key_spec": "1 Liter"}
    assert titles.compose(parts, [TUMBLER]) == "TUMBLER 1L"
    parts = {
        "brand": "",
        "product_name": "Rak Piring",
        "product_type": "Rak Piring",
        "key_spec": "2 Susun",
    }
    assert titles.compose(parts, [RAK]) == "RAK PIRING 2 SUSUN"


def test_compose_rejects_invented_and_filler_words():
    parts = {
        "brand": "Viral",
        "product_name": "Super Tumbler",
        "product_type": "Tumbler",
        "key_spec": "1 Liter",
    }
    # "Super" is not in the source and "Viral" is filler: falls back to type + spec
    assert titles.compose(parts, [TUMBLER + " Viral"]) == "TUMBLER 1L"


def test_compose_returns_none_when_nothing_fits():
    parts = {"brand": "Foo", "product_name": "Bar", "product_type": "", "key_spec": ""}
    assert titles.compose(parts, [TUMBLER]) is None


def test_rule_title_trims_type_and_filler():
    assert (
        titles.rule_title("HEURA Way Back Home Extrait de Parfum", HEURA_WBH)
        == "HEURA WAY BACK HOME"
    )
    assert titles.rule_title(RAK, RAK) == "RAK PIRING STAINLESS 2"
    assert len(titles.rule_title(TUMBLER, TUMBLER)) <= titles.MAX_CHARS


def test_suggest_falls_back_to_rules_when_llm_fails(monkeypatch):
    def boom(*a, **k):
        raise titles.llm.LLMError("down")

    monkeypatch.setattr(titles.llm, "chat_json", boom)
    r = titles.suggest(
        "HEURA Her Extrait de Parfum", "HEURA Her Extrait de Parfum Aroma Fresh", {"model": "x"}
    )
    assert r == {"title": "HEURA HER", "source": "rules", "parts": None}


def test_suggest_uses_llm_parts(monkeypatch):
    monkeypatch.setattr(
        titles.llm,
        "chat_json",
        lambda *a, **k: {
            "brand": "",
            "product_name": "",
            "product_type": "Tumbler",
            "key_spec": "1 Liter",
        },
    )
    r = titles.suggest("Tumbler Stainless 1 Liter", TUMBLER, {"model": "x"})
    assert r["title"] == "TUMBLER 1L" and r["source"] == "llm"


def test_compose_drops_type_words_from_the_name():
    # model put the concentration in product_name: nothing names the product -> rules decide
    parts = {
        "brand": "HEURA",
        "product_name": "Extrait de Parfum",
        "product_type": "Eau de Parfum",
        "key_spec": "Tahan Lama",
    }
    assert titles.compose(parts, ["HEURA Her Extrait de Parfum Aroma Fresh"]) is None
    parts = {
        "brand": "Corkcicle",
        "product_name": "Classic Tumbler",
        "product_type": "Tumbler",
        "key_spec": "16oz",
    }
    src = ["Corkcicle Classic Tumbler 16oz Stainless Steel Original"]
    assert titles.compose(parts, src) == "CORKCICLE CLASSIC"


def test_compose_without_brand_ignores_material_as_name():
    parts = {
        "brand": "",
        "product_name": "Stainless",
        "product_type": "Tumbler",
        "key_spec": "1 Liter",
    }
    assert titles.compose(parts, [TUMBLER]) == "TUMBLER 1L"
