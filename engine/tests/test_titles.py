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
    assert titles.rule_title(RAK, RAK) == "RAK PIRING STAINLESS 2 SUSUN"
    assert titles.fit_px(titles.rule_title(TUMBLER, TUMBLER)) >= titles.COMFORT_PX


def test_suggest_falls_back_to_rules_when_llm_fails(monkeypatch):
    def boom(*a, **k):
        raise titles.llm.LLMError("down")

    monkeypatch.setattr(titles.llm, "chat_json", boom)
    r = titles.suggest(
        "HEURA Her Extrait de Parfum", "HEURA Her Extrait de Parfum Aroma Fresh", {"model": "x"}
    )
    assert r == {"title": "HEURA HER", "source": "rules", "parts": None, "options": ["HEURA HER"]}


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
    assert titles.compose(parts, src) == "CORKCICLE CLASSIC TUMBLER"  # says what it is


def test_compose_without_brand_ignores_material_as_name():
    parts = {
        "brand": "",
        "product_name": "Stainless",
        "product_type": "Tumbler",
        "key_spec": "1 Liter",
    }
    assert titles.compose(parts, [TUMBLER]) == "TUMBLER 1L"


LOREAL = ("[BARU] L'Oreal Paris Infallible Laque Resistance - Lip Cream Glossy Pigmented Nyaman "
          "Lipstik Transferproof Longlasting hingga 16 Jam")


def test_compose_names_the_product_type_not_just_the_brand():
    parts = {"brand": "L'Oreal Paris", "product_name": "Infallible Laque Resistance",
             "product_type": "Lip Cream", "key_spec": "hingga 16 Jam"}
    # the full name + type only fits at 46px: the bold one wins
    assert titles.compose(parts, [LOREAL]) == "L'OREAL PARIS LIP CREAM"
    parts = {"brand": "Wardah", "product_name": "Colorfit", "product_type": "Lip Mousse",
             "key_spec": ""}
    src = ["Wardah Colorfit Velvet Matte Lip Mousse Lipstik"]
    assert titles.compose(parts, src) == "WARDAH COLORFIT LIP MOUSSE"


def test_compose_never_returns_the_brand_alone():
    parts = {"brand": "L'Oreal Paris", "product_name": "", "product_type": "", "key_spec": ""}
    assert titles.compose(parts, [LOREAL]) is None


def test_compose_takes_the_titles_spelling_of_a_corrected_word():
    parts = {"brand": "L'Oreal Paris", "product_name": "Infallible Laque Resistance",
             "product_type": "Lipstick", "key_spec": ""}
    assert titles.compose(parts, [LOREAL]) == "L'OREAL PARIS LIPSTIK"
    parts = {"brand": "Foo", "product_name": "", "product_type": "Lipgloss", "key_spec": ""}
    assert titles.compose(parts, [LOREAL]) is None  # not close to any title word


def test_compose_uses_the_short_type_when_the_type_is_long():
    src = ["L'Oreal Paris Glycolic Bright 8% ANTI-DARK SPOT BRIGHTENING SERUM"]
    parts = {"brand": "L'Oreal Paris", "product_name": "Glycolic Bright 8%",
             "product_type": "Brightening Serum", "short_type": "Serum", "key_spec": "8%"}
    assert titles.compose(parts, src) == "L'OREAL PARIS GLYCOLIC SERUM"
    src = ["Imboost Bone Effervescent Suplemen Tulang dan Gigi Rasa Jeruk @8 Tablet"]
    parts = {"brand": "Imboost", "product_name": "Bone Effervescent",
             "product_type": "Suplemen Tulang dan Gigi", "short_type": "Suplemen",
             "key_spec": "@8 Tablet"}
    assert titles.compose(parts, src) == "IMBOOST BONE SUPLEMEN"


def test_compose_reads_curly_apostrophes_and_accents():
    src = ["L’Oréal Paris Infallible Matte Resistance Liquid Lipstick for 16H"]
    parts = {"brand": "L’Oréal Paris", "product_name": "Infallible Matte Resistance",
             "product_type": "Liquid Lipstick", "short_type": "Lipstick", "key_spec": "16H"}
    assert titles.compose(parts, src) == "L'OREAL PARIS LIQUID LIPSTICK"


def test_compose_skips_a_single_piece_spec():
    parts = {"brand": "Rider", "product_name": "Vest", "product_type": "Singlet",
             "short_type": "Singlet", "key_spec": "isi 1 Pc"}
    src = ["Rider Vest - Singlet Pria R224BWH Warna Hitam isi 1 Pc"]
    assert titles.compose(parts, src) == "RIDER VEST SINGLET"


def test_cover_fit_follows_the_frame_not_a_character_count():
    assert titles.fit_px("HEURA HER") == titles.TITLE_MAX_PX
    assert titles.cover_lines("HEURA HER", 98) == ["HEURA", "HER"]  # brand on its own line
    long = "L'OREAL PARIS INFALLIBLE LAQUE RESISTANCE LIP CREAM"
    assert titles.TITLE_MIN_PX <= titles.fit_px(long) < titles.COMFORT_PX
    assert titles.fit_px(long + " TRANSFERPROOF LONGLASTING HINGGA 16 JAM") is None


RIDER = "Rider Vest - Singlet Pria R224BWH Warna Hitam isi 1 Pc"


def test_check_pitch_keeps_the_brand_and_the_listings_facts():
    assert titles.check_pitch("Rider singlet cowok hitam", "Rider", [RIDER]) == (
        "RIDER SINGLET COWOK HITAM", titles.fit_px("RIDER SINGLET COWOK HITAM"))
    assert titles.check_pitch("Singlet cowok hitam", "Rider", [RIDER]) is None  # no brand
    assert titles.check_pitch("Rider singlet terbaik no.1", "Rider", [RIDER]) is None  # claim
    assert titles.check_pitch("Rider 🔥", "Rider", [RIDER]) is None  # one word left
    long = "Rider singlet cowok hitam paling nyaman buat sehari hari"
    assert titles.check_pitch(long, "Rider", [RIDER]) is None


def test_a_cover_title_never_says_viral():
    # the owner's rule, also when the Shopee title itself says it
    listing = RIDER + " VIRAL"
    for t in ("Rider singlet cowok viral", "Rider singlet VIRAL nih", "Rider singlet viralnya",
              "Rider singlet ter-viral", "Rider singlet #viral"):
        assert titles.check_pitch(t, "Rider", [listing]) is None, t
    assert "VIRAL" not in titles.rule_title("Rider Vest Viral", listing)
    assert "viral" not in titles.PITCH_SYSTEM.lower().replace("'viral'", "", 1)  # only the ban


def test_suggest_writes_catchy_options_from_the_parts(monkeypatch):
    answers = iter([
        {"brand": "Rider", "product_name": "Vest", "product_type": "Singlet",
         "short_type": "Singlet", "key_spec": "isi 1 Pc"},
        {"titles": ["Singlet cowok viral", "Rider singlet cowok viral", "Rider singlet cowok",
                    "Rider vest hitam"]},
    ])
    monkeypatch.setattr(titles.llm, "chat_json", lambda *a, **k: next(answers))
    r = titles.suggest("Rider Vest Singlet", RIDER, {"model": "x"})
    assert r["title"] == "RIDER SINGLET COWOK" and r["source"] == "llm"
    assert r["options"] == ["RIDER SINGLET COWOK", "RIDER VEST HITAM", "RIDER VEST SINGLET"]
