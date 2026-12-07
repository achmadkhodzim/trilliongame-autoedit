from autoeditaff import social_rules as r


def test_links_rejected():
    for t in ["cek https://shope.ee/abc", "www.tokoku.com", "shope.ee/x", "vt.tiktok.com/ZS1",
              "beli di tokoku.co.id ya"]:
        assert r.has_link(t), t
    assert not r.has_link("Parfum 35ml wanginya awet. Mantap!")


def test_other_platform_named():
    assert r.names_other_platform("Racun shopee nih", "tiktok")
    assert r.names_other_platform("viral di TikTok", "shopee")
    assert not r.names_other_platform("Racun shopee nih", "shopee")


def test_ctas_stripped_and_cta_composed():
    body = r.strip_ctas("Wangi awet seharian. Klik produk di video ini! Cek keranjang kuning ya")
    assert "klik" not in body.lower() and "keranjang" not in body.lower()
    assert "Wangi awet seharian" in body
    text = r.compose("Wangi awet seharian.", ["#parfum", "#tiktokshop"])
    assert text.splitlines()[1] == r.CTA and text.splitlines()[2].startswith("#")


def test_strip_ctas_keeps_numbers_and_lines():
    assert r.strip_ctas("Cuma Rp35.000 aja. Klik link!") == "Cuma Rp35.000 aja."
    assert r.strip_ctas("Isi 3.5 ml doang") == "Isi 3.5 ml doang"
    two = "Wangi awet.\nCocok buat kerja."
    assert r.strip_ctas(two) == two


def test_hashtags_cleaned():
    tags = r.clean_hashtags(["#FYP", "#Parfum", "parfum wanita", "#viral", "#racuntiktok"],
                            "tiktok", extra=["#parfumlokal", "#rekomendasiparfum", "#wangi"])
    assert "#fyp" not in tags and "#viral" not in tags and "#racuntiktok" not in tags
    assert "#parfumwanita" in tags and tags[-1] == "#tiktokshop"
    assert 4 <= len(tags) <= 5 and all(t == t.lower() for t in tags)
    s = r.clean_hashtags(["#a", "#b", "#c", "#d", "#e", "#f"], "shopee", extra=[])
    assert s == ["#a", "#b", "#c"]


def test_no_racun_hashtags_anywhere():
    for p in ("tiktok", "shopee"):
        tags = r.clean_hashtags(["#racunshopee", "#racuntiktok", "#racunskincare", "#serum"],
                                p, extra=["#racun", "#rekomendasiserum"])
        assert not any("racun" in t for t in tags)
    assert r.clean_hashtags(["#serum"], "shopee", extra=["#rekomendasiserum"]) == [
        "#serum", "#rekomendasiserum"]


def test_check_length_tiktok_counts_body_only():
    assert r.check("x" * 150, ["#a"], "tiktok") is None
    assert r.check("x" * 151, ["#a"], "tiktok") == "too_long"
    assert r.check("", ["#a"], "shopee") == "empty"


def test_check_length_shopee_counts_whole_caption():
    tags = ["#serum", "#rekomendasiserum"]
    room = 150 - len(r.compose("", tags))
    assert r.body_limit("shopee", tags) == room
    assert len(r.compose("x" * room, tags)) == 150
    assert r.check("x" * room, tags, "shopee") is None
    assert r.check("x" * (room + 1), tags, "shopee") == "too_long"
    assert r.body_limit("tiktok", tags) == 150


def test_check_link_and_other_platform():
    assert r.check("beli di www.toko.com", ["#a"], "tiktok") == "link"
    assert r.check("racun shopee", ["#a"], "tiktok") == "other_platform"


def test_said_is_loose_but_numbers_exact():
    spoken = "jadi wanginya tuh awet banget sampe sore, botolnya 35 ml"
    assert r.said("wangi awet", spoken)
    assert r.said("wanginya awet sampai sore", spoken)  # most content words present
    assert not r.said("tahan 12 jam", spoken)
    assert not r.said("bikin kulit glowing", spoken)


def test_said_with_only_numbers_and_units():
    assert r.said("35ml", "isinya 35 ml")
    assert r.said("35 ml", "isinya 35ml")
    assert not r.said("35 ml", "isinya banyak")
    assert not r.said("50 ml", "isinya 35 ml")


def test_unsaid_numbers():
    assert r.unsaid_numbers("tahan 12 jam", "wanginya awet", "Parfum Heura") == ["12"]
    assert r.unsaid_numbers("tahan 12jam", "awet 12 jam", "") == []
    assert r.unsaid_numbers("isi 35ml", "wangi", "Parfum Heura 35 ml") == []
    assert r.unsaid_numbers("cuma 35.000", "harganya 35000", "") == []
    assert r.unsaid_numbers("diskon 50%", "wangi", "") == ["50"]
    assert r.unsaid_numbers("wangi awet", "wangi", "") == []
