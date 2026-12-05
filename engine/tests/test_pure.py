from autoeditaff.captions import ass_color, group_words
from autoeditaff.edl import base_crop, zoom_crop
from autoeditaff.shopee import parse_link
from autoeditaff.trim import merge, plan_trim, subtract

TRIM = {"enabled": True, "min_silence": 0.45, "pad": 0.1, "min_segment": 0.3,
        "remove_fillers": True, "fillers": ["eee"], "filler_regex": r"^i{2,}$", "head_keep": 0.0}


def _tr(words):
    return {"segments": [{"words": [{"w": w, "s": s, "e": e} for w, s, e in words]}]}


def test_merge_subtract():
    assert merge([(2, 3), (0, 1), (0.5, 1.5)]) == [(0, 1.5), (2, 3)]
    assert subtract([(0, 10)], [(2, 3), (5, 6)]) == [(0, 2), (3, 5), (6, 10)]


def test_trim_cuts_silence_and_fillers_but_not_words():
    t = _tr([("halo", 1.0, 1.5), ("iii", 2.0, 2.6), ("ini", 3.0, 3.4), ("bagus", 5.0, 5.5)])
    # silence 3.4-5.0, and a "silence" over 1.0-1.5 where a word was heard (must be kept)
    plan = plan_trim(t, [(1.0, 1.5), (3.4, 5.0)], 6.0, TRIM)
    keep = plan["keep"]
    assert plan["n_fillers_cut"] == 1
    assert any(s <= 1.0 and e >= 1.5 for s, e in keep)          # "halo" kept
    assert not any(s < 2.3 < e for s, e in keep)                 # filler cut
    assert not any(s < 4.2 < e for s, e in keep)                 # silence cut
    assert keep == sorted(keep)                                   # never reordered


def test_trim_retake_drops_cut_spoken_words_and_padding_never_reopens_them():
    # "ini" at 2.0-2.4 is a spoken restart: retakes marked 1.9-2.5 as a drop.
    t = _tr([("halo", 1.0, 1.5), ("ini", 2.0, 2.4), ("ini", 3.0, 3.4), ("bagus", 3.6, 4.0)])
    plan = plan_trim(t, [], 6.0, TRIM, drops=[(1.9, 2.5)])
    keep = plan["keep"]
    assert plan["n_retake_cuts"] == 1 and plan["retake_sec"] == 0.6
    assert not any(s < 2.5 and e > 1.9 for s, e in keep)         # drop cut despite heard word
    assert any(s <= 1.0 and e >= 1.5 for s, e in keep)           # words around it kept
    assert any(s <= 3.0 and e >= 4.0 for s, e in keep)
    assert keep == sorted(keep)                                   # never reordered


def test_crops_are_9x16_and_inside_frame():
    info = {"width": 1920, "height": 1080}
    b = base_crop(info, 1080, 1920, cx=0.9)
    assert b["x"] + b["w"] <= 1920 and abs(b["w"] / b["h"] - 9 / 16) < 0.01
    z = zoom_crop(b, info, 1.2, (0.99, 0.99))
    assert z["x"] >= b["x"] and z["x"] + z["w"] <= b["x"] + b["w"] + 1
    assert z["y"] + z["h"] <= b["y"] + b["h"] + 1


def test_group_words_breaks_on_punctuation_and_role():
    ws = [{"w": "ini", "s": 0, "e": 0.2, "role": "hook"}, {"w": "bagus,", "s": 0.2, "e": 0.5,
          "role": "hook"}, {"w": "banget", "s": 0.6, "e": 0.9, "role": "main"}]
    assert [len(g) for g in group_words(ws, 3, 18)] == [2, 1]


def test_ass_color():
    assert ass_color("#FFE600") == "&H0000E6FF"


def test_shopee_formats():
    a = parse_link("https://shopee.co.id/HEURA-Her-Extrait-de-Parfum-i.676595853.28863593119"
                   "?extraParams=x&amp;image_ids=id-11134207-abc")
    assert a["format"] == "slug" and a["item_id"] == "28863593119"
    assert a["slug_name"] == "HEURA Her Extrait de Parfum" and a["image_ids"] == ["id-11134207-abc"]
    b = parse_link("https://shopee.co.id/product/676595853/28863593119?x=1")
    assert b["format"] == "product" and b["shop_id"] == "676595853" and b["slug_name"] is None


def _levels(spans, duration, hop=0.05, loud=-15.0, quiet=-55.0):
    """dB per hop: `loud` inside any (start, end) span, `quiet` elsewhere."""
    n = int(round(duration / hop))
    return [loud if any(s <= k * hop < e for s, e in spans) else quiet for k in range(n)]


def test_trim_keeps_drawn_out_word_ending_heard_in_audio():
    # "aja." per whisper ends at 21.24, but the speaker drags "ajaaa" on until 21.6;
    # the next word comes 3 s later, so the wordless gap gets cut.
    t = _tr([("segini", 20.5, 21.0), ("aja.", 21.04, 21.24), ("Terus", 24.39, 24.7)])
    lv = _levels([(20.5, 21.6), (24.39, 24.7)], 26.0)
    cfg = {**TRIM, "silence_db": -35, "max_wordless_gap": 1.2}
    keep = plan_trim(t, [(21.6, 24.39)], 26.0, cfg, levels=lv)["keep"]
    first = next(k for k in keep if k[0] <= 21.04 < k[1])
    assert first[1] >= 21.6                                       # whole "ajaaa" kept
    assert not any(s < 22.5 < e for s, e in keep)                 # pause still cut
    # without levels the old behaviour stands (cut right after whisper's word end)
    old = plan_trim(t, [(21.6, 24.39)], 26.0, cfg)["keep"]
    assert next(k for k in old if k[0] <= 21.04 < k[1])[1] < 21.5


def test_trim_audio_extension_stops_at_next_word_and_cap():
    # loud audio runs on for 3 s after "aja" (handling noise): extension capped at 1 s
    t = _tr([("aja", 1.0, 1.3), ("lagi", 6.0, 6.4)])
    lv = _levels([(1.0, 4.3), (6.0, 6.4)], 8.0)
    cfg = {**TRIM, "silence_db": -35, "max_wordless_gap": 1.2}
    keep = plan_trim(t, [], 8.0, cfg, levels=lv)["keep"]
    first = next(k for k in keep if k[0] <= 1.0 < k[1])
    assert 2.2 <= first[1] <= 2.45


def test_trim_long_whisper_word_does_not_protect_silence():
    # whisper stretches "bisa" over 33.47-35.39 but the audio is silent 33.55-35.1
    t = _tr([("kalian", 33.13, 33.47), ("bisa", 33.47, 35.39), ("cium", 35.39, 35.73)])
    lv = _levels([(33.0, 33.55), (35.1, 35.8)], 37.0)
    cfg = {**TRIM, "silence_db": -35, "max_wordless_gap": 1.2}
    keep = plan_trim(t, [(33.55, 35.1)], 37.0, cfg, levels=lv)["keep"]
    assert not any(s < 34.3 < e for s, e in keep)
    assert any(s <= 35.1 and e >= 35.73 for s, e in keep)        # "cium" kept from its onset


def test_hook_candidate_keeps_drawn_out_last_word():
    from autoeditaff.hook import candidates

    t = _tr([("padahal", 18.4, 18.9), ("harganya", 18.9, 19.6), ("cuma", 19.6, 20.0),
             ("segini", 20.0, 21.0), ("aja.", 21.04, 21.24), ("Terus", 24.39, 24.7)])
    cfg = {"min_len": 2.0, "max_len": 4.0, "skip_start": 0.0}
    lv = _levels([(18.4, 21.6), (24.39, 24.7)], 26.0)
    ends = [c["end"] for c in candidates(t, cfg, levels=lv) if c["text"].endswith("aja.")]
    assert ends and min(ends) >= 21.6


def test_caption_y_reaches_edges_without_leaving_frame():
    from autoeditaff.captions import caption_center_y

    half = 78 * 0.65 + 5
    assert caption_center_y(1920, 0.0, 78, 5) == round(half)  # flush top
    assert caption_center_y(1920, 1.0, 78, 5) == round(1920 - half)  # flush bottom
    assert caption_center_y(1920, 0.5, 78, 5) == 960


def test_word_gap_adds_spacing_only_when_set():
    from autoeditaff.captions import word_gap
    assert word_gap(0) == " "
    assert word_gap(12) == r"{\fsp12} {\fsp0}"
    assert word_gap(-5) == " "  # never squeeze words together


def test_spell_number_indonesian():
    from autoeditaff.align import letters, spell_number

    assert spell_number(3) == "tiga"
    assert spell_number(12) == "dua belas"
    assert spell_number(150) == "seratus lima puluh"
    assert spell_number(2025) == "dua ribu dua puluh lima"
    vocab = {c: i for i, c in enumerate("abcdefghijklmnopqrstuvwxyz")}
    assert letters("8-12", vocab) == "delapanduabelas"


def test_viterbi_finds_letters_in_order():
    import numpy as np

    from autoeditaff.align import viterbi

    # blank=0, a=1, b=2; frames: blank a a blank blank b blank
    seq = [0, 1, 1, 0, 0, 2, 0]
    logp = np.full((len(seq), 3), np.log(0.05))
    for t, k in enumerate(seq):
        logp[t, k] = np.log(0.9)
    assert viterbi(logp, [1, 2]) == [(1, 2), (5, 5)]
    assert viterbi(logp[:1], [1, 2]) == []                 # too short for the letters


def test_openai_provider_sends_schema_and_reads_json(monkeypatch):
    import httpx

    from autoeditaff import llm

    seen = {}

    def fake_post(url, json=None, headers=None, timeout=None):
        seen.update(url=url, body=json, auth=headers["Authorization"])
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"a": 1}'}}]},
                              request=httpx.Request("POST", url))

    monkeypatch.setattr(llm.httpx, "post", fake_post)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    cfg = {"provider": "openai", "model": "gpt-4.1", "temperature": 0.3}
    assert llm.chat_json(cfg, "sys", "user", {"type": "object"}) == {"a": 1}
    assert seen["url"] == "https://api.openai.com/v1/chat/completions"
    assert seen["auth"] == "Bearer sk-test" and seen["body"]["temperature"] == 0.3
    assert seen["body"]["response_format"]["type"] == "json_schema"
    monkeypatch.delenv("OPENAI_API_KEY")
    import pytest

    with pytest.raises(llm.LLMError, match="no API key"):
        llm.chat_json(cfg, "sys", "user", {"type": "object"})


def test_zoom_ease_starts_unzoomed_and_lands_on_the_zoom_crop():
    from autoeditaff.render import video_chain
    base = {"x": 420, "y": 0, "w": 1080, "h": 1920}
    crop = {"x": 478, "y": 92, "w": 964, "h": 1714}
    seg = {"zoom": 1.12, "ramp": 0.4, "crop": crop}
    instant = video_chain({**seg, "ramp": 0.0}, base, 1080, 1920, 30)
    assert instant.startswith("crop=964:1714:478:92,") and "zoompan" not in instant
    eased = video_chain(seg, base, 1080, 1920, 30)
    assert eased.startswith("crop=1080:1920:420:0,") and "zoompan=" in eased
    assert "min(on/12.00,1)" in eased  # 0.4 s at 30 fps
    # at full zoom the pinch anchor puts the window exactly on the zoom crop
    ax = float(eased.split("x='")[1].split("*")[0])
    iw = 1080 * 2
    assert abs(ax * (1 - 1 / 1.12) - (crop["x"] - base["x"]) / base["w"] * iw) < 0.1
    # old EDLs without base_crop keep the punch-in
    assert "zoompan" not in video_chain(seg, None, 1080, 1920, 30)


def test_shopee_affiliate_short_link(monkeypatch):
    import autoeditaff.shopee as sh

    class R:
        url = "https://shopee.co.id/opaanlp/62579622/28240256107?__mobile__=1&gads_t_sig=x"

    seen = []
    monkeypatch.setattr(sh.httpx, "head", lambda u, **k: seen.append(u) or R())
    c = sh.parse_link("https://s.shopee.co.id/8VB0yFSaMC")
    assert seen == ["https://s.shopee.co.id/8VB0yFSaMC"]  # s.shopee.* is followed
    assert c["format"] == "product" and c["shop_id"] == "62579622"
    assert c["item_id"] == "28240256107" and c["slug_name"] is None


def test_link_without_product_is_an_error(monkeypatch, tmp_path):
    import pytest

    from autoeditaff import catalog, shopee
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    monkeypatch.setattr(shopee, "fetch_product", lambda *a, **k: {
        "item_id": None, "name": None, "title": None, "url": "u", "ref_photo": None, "note": None})
    with pytest.raises(ValueError, match="no Shopee product"):
        catalog.add_from_link("https://shopee.co.id/some-shop-page", {})
    assert not (catalog.catalog_dir() / "manual.json").exists()


def test_link_without_name_is_saved_with_its_item_id_on_the_link(monkeypatch, tmp_path):
    from autoeditaff import catalog, shopee
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    monkeypatch.setattr(shopee, "fetch_product", lambda *a, **k: {
        "item_id": "28240256107", "name": None, "title": None, "url": "u", "ref_photo": None,
        "note": None})
    e = catalog.add_from_link("https://s.shopee.co.id/8VB0yFSaMC", {})
    assert e["id"] == "P0001" and e["item_id"] == "28240256107"
    assert not e["name"] and e["incomplete"] is True
    assert e["url"] == "https://s.shopee.co.id/8VB0yFSaMC"  # the affiliate link is kept
    assert "name" in e["note"] and "photo" in e["note"]


def test_image_id_of_accepts_ids_and_cdn_urls_only():
    from autoeditaff.catalog import image_id_of
    assert image_id_of("id-11134207-7r98o-lxyz12ab") == "id-11134207-7r98o-lxyz12ab"
    assert image_id_of("https://down-id.img.susercontent.com/file/abcd1234ef_tn") == "abcd1234ef"
    assert image_id_of("https://evil.example.com/file/abcd1234ef") is None
    assert image_id_of("../../etc") is None and image_id_of("") is None


def test_fill_from_page_fills_name_and_photo_but_keeps_user_edits(monkeypatch, tmp_path):
    from autoeditaff import catalog, shopee, titles
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    monkeypatch.setattr(shopee, "short_name", lambda cfg, t: "ACME Serum")
    monkeypatch.setattr(titles, "suggest", lambda *a, **k: {"title": "ACME"})
    got = []

    def fake_download(iid, dest):
        got.append(iid)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(b"jpg")
        return dest
    monkeypatch.setattr(shopee, "download_image", fake_download)
    _product_with_link("28240256107", url="https://s.shopee.co.id/x", name=None,
                       ref_photo=None, incomplete=True)
    e = catalog.fill_from_page("28240256107", "123", "ACME Serum Glowing 30ml  Original",
                               "https://down-id.img.susercontent.com/file/abcdef12_tn", {})
    assert e["name"] == "ACME Serum" and e["title"] == "ACME Serum Glowing 30ml Original"
    assert got == ["abcdef12"] and e["incomplete"] is False and e["shop_id"] == "123"
    assert e["url"] == "https://s.shopee.co.id/x"  # the affiliate link is kept
    e["name"] = "My name"
    catalog.save(e)
    e2 = catalog.fill_from_page("28240256107", "123", "Other", "abcdef99", {})
    assert e2["name"] == "My name" and got == ["abcdef12"]  # nothing re-downloaded


def test_fill_from_page_rejects_bad_ids(monkeypatch, tmp_path):
    import pytest

    from autoeditaff import catalog
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    with pytest.raises(ValueError):
        catalog.fill_from_page("../x", None, "t", None, {})
    with pytest.raises(ValueError):
        catalog.fill_from_page("123456", "1/2", "t", None, {})


def test_relinking_keeps_what_the_product_page_gave(monkeypatch, tmp_path):
    from autoeditaff import catalog, shopee
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    photo = tmp_path / "p.jpg"
    photo.write_bytes(b"x")
    _product_with_link("28240256107", shop="62579622", name="L'Oreal Lip",
                       title="L'Oreal Paris Infallible Lip Cream", ref_photo=str(photo),
                       cover_title="L'OREAL LIP CREAM", filled_from="page")
    monkeypatch.setattr(shopee, "fetch_product", lambda *a, **k: {
        "item_id": "28240256107", "shop_id": None, "name": None, "title": None, "url": "u",
        "ref_photo": None, "note": "link has no image_ids; pass --ref"})
    e = catalog.add_from_link("https://s.shopee.co.id/8VB0yFSaMC", {})
    assert e["title"] == "L'Oreal Paris Infallible Lip Cream" and e["shop_id"] == "62579622"
    assert e["incomplete"] is False and not e["note"] and e["name"] == "L'Oreal Lip"


def test_refetching_a_product_keeps_the_typed_file_name(monkeypatch, tmp_path):
    from autoeditaff import catalog, shopee
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    monkeypatch.setattr(shopee, "fetch_product", lambda *a, **k: {
        "item_id": "111", "name": "Sunsilk Shampoo Pouch", "title": "t",
        "url": "https://shopee.co.id/product/1/111", "ref_photo": None, "note": None})
    _product_with_link("111", name="Sunsilk Shampoo Pouch", cover_title="Sunsilk Pouch",
                       cover_title_source="user", file_name="shampoosunsilkpouch")
    e = catalog.add_from_link("https://shopee.co.id/product/1/111", {})
    assert e["file_name"] == "shampoosunsilkpouch"
    assert e["cover_title_source"] == "user"


def _product_with_link(item, shop=None, url=None, **fields):
    """A catalog product holding one Shopee link (the old files were keyed by item id)."""
    from contextlib import closing

    from afstore import products as store

    from autoeditaff import catalog
    with closing(catalog.db()) as c:
        p = store.save_product(c, fields)
        store.add_link(c, p["id"], url or f"https://shopee.co.id/product/{shop or 1}/{item}",
                       item_id=item, shop_id=shop)
        return store.get_product(c, p["id"])
