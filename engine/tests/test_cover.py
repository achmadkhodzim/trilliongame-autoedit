
import pytest
from PIL import Image

from autoeditaff import catalog, cover, tagline
from autoeditaff.llm import LLMError


def _setup(tmp_path, monkeypatch, item="41632673240", **fields):
    """A catalog product with one Shopee link (old job files name the item id)."""
    from contextlib import closing

    from afstore import products as store

    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    with closing(catalog.db()) as c:
        p = store.save_product(c, fields or {"name": "HEURA Way Back Home"})
        store.add_link(c, p["id"], f"https://shopee.co.id/product/1/{item}", item_id=item)
    return p


def test_find_by_id_then_name(tmp_path, monkeypatch):
    p = _setup(tmp_path, monkeypatch)
    assert catalog.find("41632673240", "x")["id"] == p["id"]
    assert catalog.find(p["id"], "x")["id"] == p["id"]
    assert catalog.find(None, "HEURA Way Back Home")["id"] == p["id"]
    assert catalog.find(None, "nope") is None


def test_cover_title_initialised_and_kept(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    assert catalog.cover_title(catalog.find("41632673240", "x"), "x") == "HEURA WAY BACK HOME"
    data = catalog.find("41632673240", "x")
    assert data["cover_title"] == "HEURA WAY BACK HOME"
    data["cover_title"] = "HEURA HER"
    catalog.save(data)
    assert catalog.cover_title(catalog.find("41632673240", "x"), "x") == "HEURA HER"


def test_cover_title_no_catalog_entry():
    assert catalog.cover_title(None, "Parfum Lokal") == "Parfum Lokal"


TRANSCRIPT = {"segments": [{"start": 0, "end": 10, "text": "x", "words": [
    {"w": "wangi", "s": 0.9, "e": 1.1, "p": 1.0},
    {"w": "hook", "s": 4.9, "e": 5.1, "p": 1.0},
    {"w": "luar", "s": 8.9, "e": 9.1, "p": 1.0}]}]}
EDL = {"segments": [{"role": "main", "src": [0, 2], "out": [0, 2]},
                    {"role": "hook", "src": [4, 6], "out": [0, 2]}]}
SPOKEN_TRANSCRIPT = {"segments": [{"start": 0, "end": 4, "text": "x", "words": [
    {"w": w, "s": i * 0.3, "e": i * 0.3 + 0.2, "p": 1.0}
    for i, w in enumerate(["promonya", "jangan", "sampai", "kehabisan", "ya"])]}]}
SPOKEN_EDL = {"segments": [{"role": "main", "src": [0, 4], "out": [0, 4]}]}


def _fake(monkeypatch, *replies):
    calls = iter(replies)

    def fake(cfg, system, user, schema, unload=True):
        r = next(calls)
        if isinstance(r, Exception):
            raise r
        return r

    monkeypatch.setattr(tagline, "chat_json", fake)


def _pick(tr=SPOKEN_TRANSCRIPT, edl=SPOKEN_EDL):
    return tagline.pick_tagline(tr, edl, "Parfum X", {"provider": "ollama"}, {"model": "m"})


def test_spoken_text_uses_main_segments_only():
    assert tagline.spoken_text(TRANSCRIPT, EDL) == "wangi"


def test_is_spoken():
    assert tagline.is_spoken("jangan kehabisan promonya", "promonya jangan sampai kehabisan ya")
    assert not tagline.is_spoken("wangi tahan 12 jam", "wanginya enak banget")
    assert not tagline.is_spoken("", "x")
    assert not tagline.is_spoken("diskon 70% hari ini", "diskon 50% hari ini aja")
    assert not tagline.is_spoken("tahan 24 jam", "wanginya tahan 8 jam")
    assert tagline.is_spoken("tahan 8 jam", "wanginya tahan 8 jam")


def test_mentions_offer():
    assert tagline.mentions_offer("diskon 50%")
    assert tagline.mentions_offer("Rp99")
    assert tagline.mentions_offer("Rp 99.000")
    assert tagline.mentions_offer("cuma Rp99 ribu")
    assert not tagline.mentions_offer("wangi mewah seharian")
    assert not tagline.mentions_offer("parfum terbaik")


def test_pick_transcript_ok(monkeypatch):
    _fake(monkeypatch, {"text": "jangan sampai kehabisan promonya", "start": 0.0, "end": 1.5})
    r = _pick()
    assert r["source"] == "transcript" and r["needs_review"] is False
    assert r["start"] == 0.0 and r["end"] == 1.5


def test_pick_falls_back_to_generated(monkeypatch):
    _fake(monkeypatch, {"text": "kualitas premium garansi", "start": 0, "end": 1},
          {"text": "kualitas premium garansi", "start": 0, "end": 1},
          {"text": "kualitas premium garansi", "start": 0, "end": 1},
          {"text": "wangi mewah seharian"})
    r = _pick()
    assert r["source"] == "generated" and r["needs_review"] is True
    assert r["text"] == "wangi mewah seharian"


def test_generated_with_offer_rejected(monkeypatch):
    _fake(monkeypatch, {"text": "kualitas premium garansi", "start": 0, "end": 1},
          {"text": "kualitas premium garansi", "start": 0, "end": 1},
          {"text": "kualitas premium garansi", "start": 0, "end": 1},
          {"text": "diskon gede hari ini"})
    assert _pick()["source"] == "none"


def test_generated_too_short_rejected(monkeypatch):
    _fake(monkeypatch, {"text": "kualitas premium garansi", "start": 0, "end": 1},
          {"text": "kualitas premium garansi", "start": 0, "end": 1},
          {"text": "kualitas premium garansi", "start": 0, "end": 1},
          {"text": "wangi mewah"})
    assert _pick()["source"] == "none"


def test_cta_then_valid_retry_gives_transcript(monkeypatch):
    seen = []
    replies = iter([{"text": "mending langsung amankan deh dari keranjang aku", "start": 0,
                     "end": 1},
                    {"text": "jangan kehabisan promonya", "start": 0.0, "end": 1.5}])

    def fake(cfg, system, user, schema, unload=True):
        seen.append(user)
        return next(replies)

    monkeypatch.setattr(tagline, "chat_json", fake)
    r = _pick()
    assert r["source"] == "transcript" and r["text"] == "jangan kehabisan promonya"
    assert "7 kata" in seen[1] or "ajakan" in seen[1]


def test_is_cta():
    assert tagline.is_cta("amankan dari keranjang aku")
    assert tagline.is_cta("Klik link di bio")
    assert tagline.is_cta("beli sekarang juga")
    assert not tagline.is_cta("jangan kehabisan promonya")
    assert not tagline.is_cta("wangi tahan lama")


def test_llm_down(monkeypatch):
    _fake(monkeypatch, LLMError("down"))
    r = _pick()
    assert r["text"] is None and r["source"] == "none" and r["needs_review"] is True


def test_unknown_provider():
    with pytest.raises(ValueError):
        tagline.pick_tagline(TRANSCRIPT, EDL, "p", {"provider": "x"}, {})


# --- HTML cover rendering (Playwright) ---

needs_chromium = pytest.mark.skipif(
    not cover.chromium_available(), reason="Playwright Chromium not installed"
)


def _gray_jpeg(tmp_path):
    img = tmp_path / "frame.jpg"
    Image.new("RGB", (1080, 1920), (128, 128, 128)).save(img, quality=90)
    return img


@needs_chromium
def test_render_cover_size(tmp_path):
    out = tmp_path / "cover.jpg"
    res = cover.render_covers([_gray_jpeg(tmp_path)], "HEURA HER", "jangan kehabisan promonya",
                              "cover-frame", [out])
    assert res == [out] and out.exists()
    im = Image.open(out).convert("RGB")
    assert im.size == (1080, 1920)
    r, g, b = im.getpixel((94, 960))
    assert r > 120 and g < 80 and b < 90


@needs_chromium
def test_render_long_text_fits(tmp_path):
    info = cover.render_info(_gray_jpeg(tmp_path), "HEURA Way Back Home Extrait de Parfum",
                             "wanginya tahan lama banget seharian penuh", "cover-frame")
    assert info["overflow"] is False


@needs_chromium
def test_render_escapes_text(tmp_path):
    title = '<b>A&B</b> "Q"'
    info = cover.render_info(_gray_jpeg(tmp_path), title, None, "cover-frame")
    assert info["title_text"] == title


def test_render_background_blur_option(tmp_path):
    frame = _gray_jpeg(tmp_path)
    assert cover.render_info(frame, "HEURA HER", None, "cover-frame")["bg_blur"] == 40
    info = cover.render_info(frame, "HEURA HER", None, "cover-frame", {"blur": 12})
    assert info["bg_blur"] == 12
    assert cover.render_info(frame, "HEURA HER", None, "cover-frame", {"blur": 0})["bg_blur"] == 0


def test_template_dir_unknown():
    with pytest.raises(KeyError):
        cover.template_dir("nope")


def test_merge_cover_state_keeps_edit():
    from autoeditaff import pipeline

    old = {"tagline": "wangi mewah seharian", "edited": True, "source": "transcript"}
    m = pipeline.merge_cover_state(old, {"text": "lain", "source": "generated"})
    assert m["tagline"] == "wangi mewah seharian"
    assert m["edited"] is True and m["needs_review"] is False
    assert m["source"] == "transcript"


def test_merge_cover_state_fresh():
    from autoeditaff import pipeline

    m = pipeline.merge_cover_state(None, {"text": "baru", "source": "generated",
                                          "needs_review": True})
    assert m["tagline"] == "baru" and m["edited"] is False
    assert m["source"] == "generated" and m["needs_review"] is True


def _fake_job(tmp_path, monkeypatch):
    from autoeditaff.job import Job

    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    d = tmp_path / "work" / "j1"
    d.mkdir(parents=True)
    job = Job("j1", d)
    job.write("job.json", {"job_id": "j1", "video": "v.mp4", "product": "Parfum X"})
    job.write("transcript.json", {"segments": [], "words": []})
    job.write("edl.json", {"segments": []})
    frames = []
    for k in (1, 2):
        (d / "frames").mkdir(exist_ok=True)
        p = d / "frames" / f"frame_thumb{k}.jpg"
        p.write_bytes(b"x")
        frames.append({"path": str(p), "t": k, "vis": 1.0})
    job.write("thumbnails.json", frames)
    return job


def test_step_cover_llm_down_still_renders(tmp_path, monkeypatch):
    from autoeditaff import pipeline

    job = _fake_job(tmp_path, monkeypatch)
    calls = {}

    def fake_render(frames, title, tagline, template, out_paths, quality=92, options=None):
        calls.update(title=title, tagline=tagline, n=len(out_paths), options=options)
        for p in out_paths:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(b"c")
        return [{"overflow": False} for _ in out_paths]

    monkeypatch.setattr(pipeline.tagline_mod, "pick_tagline", lambda *a, **k: {
        "text": None, "source": "none", "start": None, "end": None, "needs_review": True})
    monkeypatch.setattr(pipeline.cover_mod, "render_covers_info", fake_render)
    pipeline.step_cover(job)
    c = job.read("cover.json")
    assert c["needs_review"] is True and calls["tagline"] is None and calls["n"] == 2
    assert calls["title"] == "Parfum X" and len(c["covers"]) == 2
    assert calls["options"] == {"blur": 40}


def test_cover_in_steps():
    from autoeditaff import pipeline

    assert pipeline.STEPS[-2:] == ["cover", "social"] and "cover" in pipeline.OUTPUTS


def test_step_cover_pick_raises_still_renders(tmp_path, monkeypatch):
    from autoeditaff import pipeline

    job = _fake_job(tmp_path, monkeypatch)
    calls = {}

    def fake_render(frames, title, tagline, template, out_paths, quality=92, options=None):
        calls["tagline"] = tagline
        for p in out_paths:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(b"c")
        return [{"overflow": False} for _ in out_paths]

    def boom(*a, **k):
        raise RuntimeError("boom")

    monkeypatch.setattr(pipeline.tagline_mod, "pick_tagline", boom)
    monkeypatch.setattr(pipeline.cover_mod, "render_covers_info", fake_render)
    pipeline.step_cover(job)
    c = job.read("cover.json")
    assert c["needs_review"] is True and c["source"] == "none" and calls["tagline"] is None


def test_skipped_step_keeps_prior_summary_details(tmp_path):
    from autoeditaff import pipeline
    from autoeditaff.job import Job
    job = Job("j1", tmp_path)
    job.write(pipeline.OUTPUTS["probe"], {})
    job.write("summary.json", {"steps": {"probe": {"duration": 12.5, "sec": 0.3}}})
    out = pipeline.run(job, steps=["probe"])
    assert out["steps"]["probe"] == {"duration": 12.5, "sec": 0.3}
    job2 = Job("j2", tmp_path / "x")
    job2.dir.mkdir()
    job2.write(pipeline.OUTPUTS["probe"], {})
    assert pipeline.run(job2, steps=["probe"])["steps"]["probe"] == {"skipped": "exists"}


def test_step_cover_legacy_frames_regenerated(tmp_path, monkeypatch):
    from autoeditaff import pipeline

    job = _fake_job(tmp_path, monkeypatch)
    out = tmp_path / "output"
    legacy = [{"path": str(out / f"j1_thumb{k}.jpg"), "t": k, "vis": 1.0} for k in (1, 2)]
    job.write("thumbnails.json", legacy)
    seen = {}

    def fake_thumbs(j):
        plain = [{"path": str(j.dir / "frames" / f"frame_thumb{k}.jpg"), "t": k, "vis": 1.0}
                 for k in (1, 2)]
        j.write("thumbnails.json", plain)
        seen["regen"] = True
        return {"thumbnails": plain}

    def fake_render(frames, title, tagline, template, out_paths, quality=92, options=None):
        seen["frames"] = [str(f) for f in frames]
        return [{"overflow": False} for _ in out_paths]

    monkeypatch.setattr(pipeline, "step_thumbnails", fake_thumbs)
    monkeypatch.setattr(pipeline.tagline_mod, "pick_tagline", lambda *a, **k: {
        "text": "x", "source": "transcript", "needs_review": False})
    monkeypatch.setattr(pipeline.cover_mod, "render_covers_info", fake_render)
    pipeline.step_cover(job)
    assert seen["regen"] and all("frames" in f for f in seen["frames"])


def test_step_cover_overflow_flags_review(tmp_path, monkeypatch):
    from autoeditaff import pipeline

    job = _fake_job(tmp_path, monkeypatch)
    monkeypatch.setattr(pipeline.tagline_mod, "pick_tagline", lambda *a, **k: {
        "text": "x", "source": "transcript", "needs_review": False})
    monkeypatch.setattr(pipeline.cover_mod, "render_covers_info",
                        lambda *a, **k: [{"overflow": False}, {"overflow": True}])
    pipeline.step_cover(job)
    c = job.read("cover.json")
    assert c["needs_review"] is True and c["overflow"] == [False, True]


def _set_product_confirmed(job, flags):
    frames = job.read("thumbnails.json")
    for t, flag in zip(frames, flags, strict=True):
        t["product_confirmed"] = flag
    job.write("thumbnails.json", frames)


def _cover_with_flags(tmp_path, monkeypatch, flags, tagline_review=False):
    from autoeditaff import pipeline

    job = _fake_job(tmp_path, monkeypatch)
    _set_product_confirmed(job, flags)
    monkeypatch.setattr(pipeline.tagline_mod, "pick_tagline", lambda *a, **k: {
        "text": "x", "source": "transcript", "needs_review": tagline_review})
    monkeypatch.setattr(pipeline.cover_mod, "render_covers_info",
                        lambda frames, *a, **k: [{"overflow": False} for _ in frames])
    pipeline.step_cover(job)
    return job.read("cover.json")


def test_step_cover_first_cover_without_product_flags_review(tmp_path, monkeypatch):
    c = _cover_with_flags(tmp_path, monkeypatch, [False, True])
    assert c["product_shown"] == [False, True] and c["needs_review"] is True


def test_step_cover_all_products_shown_keeps_tagline_review(tmp_path, monkeypatch):
    c = _cover_with_flags(tmp_path, monkeypatch, [True, True])
    assert c["product_shown"] == [True, True] and c["needs_review"] is False


def test_step_cover_only_later_cover_without_product_not_flagged(tmp_path, monkeypatch):
    c = _cover_with_flags(tmp_path, monkeypatch, [True, False])
    assert c["product_shown"] == [True, False] and c["needs_review"] is False


def test_step_cover_disabled_still_records_product_shown(tmp_path, monkeypatch):
    from autoeditaff import pipeline

    job = _fake_job(tmp_path, monkeypatch)
    _set_product_confirmed(job, [False, True])
    monkeypatch.setattr(pipeline, "load_template",
                        lambda name: {"cover": {"enabled": False, "template": "cover-frame"}})
    pipeline.step_cover(job)
    c = job.read("cover.json")
    assert c["product_shown"] == [False, True] and c["needs_review"] is True


def test_step_cover_chromium_missing_copies_plain(tmp_path, monkeypatch):
    from pathlib import Path

    from autoeditaff import pipeline

    job = _fake_job(tmp_path, monkeypatch)
    monkeypatch.setattr(pipeline.tagline_mod, "pick_tagline", lambda *a, **k: {
        "text": "x", "source": "transcript", "needs_review": False})

    def boom(*a, **k):
        raise RuntimeError("no chromium")

    monkeypatch.setattr(pipeline.cover_mod, "render_covers_info", boom)
    pipeline.step_cover(job)
    c = job.read("cover.json")
    assert c["needs_review"] is True and all(Path(p).exists() for p in c["covers"])


def test_add_from_link_preserves_user_edits(tmp_path, monkeypatch):
    from autoeditaff import shopee

    p = _setup(tmp_path, monkeypatch, "99", name="My Name", cover_title="HEURA HER")
    monkeypatch.setattr(shopee, "fetch_product", lambda *a, **k: {
        "item_id": "99", "name": "Scraped", "title": "t",
        "url": "https://shopee.co.id/x-i.1.99", "ref_photo": "r.jpg", "note": "n"})
    e = catalog.add_from_link("https://shopee.co.id/x-i.1.99", {})
    assert e["cover_title"] == "HEURA HER" and e["name"] == "My Name"
    assert catalog.find(p["id"], "x")["cover_title"] == "HEURA HER" and len(e["links"]) == 1


def test_tagline_must_fit_one_line():
    assert tagline.tag_fit_px("wangi tahan seharian") == tagline.TAG_MAX_PX
    assert tagline.fits_one_line("rasanya masih lembab banget enak banget")
    long = "kulit jadi kenyal lembab dan glowing banget seharian penuh tanpa lengket sama sekali"
    assert not tagline.fits_one_line(long)
    assert 30 <= tagline.max_chars() <= 60


def test_pick_asks_again_when_tagline_is_too_long(monkeypatch):
    seen = []
    long = "jangan sampaiiiiiii kehabisannnnnnnnnn promonyaaaaaaaaaaaa guysssssss banget"

    def fake(cfg, system, user, schema, unload=True):
        seen.append(user)
        return ({"text": long, "start": 0, "end": 1} if len(seen) == 1 else
                {"text": "jangan sampai kehabisan promonya", "start": 0, "end": 1})

    monkeypatch.setattr(tagline, "chat_json", fake)
    r = _pick()
    assert r["text"] == "jangan sampai kehabisan promonya"
    assert "tidak muat 1 baris" in seen[1]
