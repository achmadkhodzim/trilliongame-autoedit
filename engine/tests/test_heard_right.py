"""The transcript says what was said: no word twice that was said once, none left out."""

from autoeditaff.relisten import drop_echoes, fill_holes


def w(text: str, s: float, e: float, p: float = 0.95) -> dict:
    return {"w": text, "s": s, "e": e, "p": p}


def take(*segs: list[dict]) -> dict:
    return {
        "n_words": sum(map(len, segs)),
        "n_segments": len(segs),
        "segments": [
            {"start": s[0]["s"], "end": s[-1]["e"], "text": " ".join(x["w"] for x in s), "words": s}
            for s in segs
        ],
    }


def flat(t: dict) -> list[str]:
    return [x["w"] for s in t["segments"] for x in s["words"]]


class Fits:
    """The sound fits one reading best: every word more or less than `said` costs 10."""

    def __init__(self, said: str) -> None:
        self.said = said.split()

    def fit(self, words: list[dict], a: float, b: float) -> float:
        return -10.0 * abs(len(words) - len(self.said))


def hears(*words: dict):
    return lambda a, b: [x for x in words if a <= (x["s"] + x["e"]) / 2 <= b]


# IMG_6361: "... bisa langsung | Langsung beli": Whisper wrote the last word of one piece again
# at the start of the next; it was said once
ECHO = take(
    [w("bisa", 60.9, 61.1), w("langsung", 61.2, 61.42, 0.998)],
    [w("Langsung", 61.42, 61.64, 0.608), w("beli", 61.7, 61.9)],
)


def test_a_word_said_once_is_written_once():
    out, report = drop_echoes(
        ECHO,
        Fits("bisa langsung beli"),
        hears(w("bisa", 60.9, 61.1), w("langsung", 61.2, 61.6), w("beli", 61.7, 61.9)),
    )
    assert flat(out) == ["bisa", "langsung", "beli"]
    assert out["n_words"] == 3
    assert out["segments"][1]["text"] == "beli"
    assert report == [{"text": "Langsung", "s": 61.2, "e": 61.64}]


def test_a_word_said_twice_stays_twice():
    # IMG_6363: "... yang satu ini. Ini linknya ..."
    t = take(
        [w("satu", 87.1, 87.3), w("ini.", 87.5, 87.7)],
        [w("Ini", 87.84, 87.96), w("linknya", 88.0, 88.4)],
    )
    out, report = drop_echoes(t, Fits("satu ini ini linknya"), hears())
    assert out == t and report == []


def test_a_repeat_whisper_hears_twice_stays_even_when_the_sound_is_unclear():
    heard = hears(w("langsung", 61.2, 61.4), w("langsung", 61.42, 61.64))
    out, _ = drop_echoes(ECHO, Fits("bisa langsung beli"), heard)
    assert out == ECHO


def test_the_surer_copy_is_the_one_that_stays():
    t = take(
        [w("penasaran", 1.0, 1.5), w("Jadi", 1.5, 1.7, 0.5)],
        [w("Jadi,", 1.7, 1.9, 0.99), w("kalau", 2.0, 2.2)],
    )
    out, _ = drop_echoes(t, Fits("penasaran jadi kalau"), hears(w("jadi", 1.6, 1.9)))
    assert flat(out) == ["penasaran", "Jadi,", "kalau"]


def test_a_phrase_written_twice_was_said_twice():
    # IMG_6336: "Silk protein dan juga silk protein dan juga": a real second try, which
    # Whisper, hearing it in one go, joins into one
    t = take(
        [w("dari", 1.2, 1.4), w("sekarang", 1.4, 1.6)],
        [w("dari", 1.6, 1.7, 0.4), w("sekarang", 1.7, 1.9, 0.4), w("ya", 2.0, 2.1)],
    )
    out, _ = drop_echoes(t, Fits("dari sekarang ya"), hears(w("dari", 1.2, 1.4)))
    assert out == t


def test_repeats_far_apart_were_both_said():
    t = take([w("Ada", 64.3, 64.7)], [w("Ada", 72.0, 72.12), w("manis", 72.2, 72.5)])
    out, _ = drop_echoes(t, Fits("ada manis"), hears(w("ada", 64.3, 64.7)))
    assert out == t


def test_reduplication_is_one_word_not_an_echo():
    # "bener -bener", "cowok -cowok": Whisper writes the second half with a dash
    t = take([w("bener", 50.0, 50.2), w("-bener", 50.2, 50.5), w("ringan", 50.6, 51.0)])
    out, _ = drop_echoes(t, Fits("benerbener ringan"), hears(w("bener-bener", 50.0, 50.5)))
    assert out == t


def test_a_word_tried_twice_with_a_breath_between_stays_twice():
    # IMG_6380: "late, | 0.6 s | late": two sounds, so two words, unless the score is clear
    t = take([w("late,", 173.6, 173.9), w("late", 174.5, 174.8), w("nomor", 175.0, 175.3)])
    out, _ = drop_echoes(t, Fits("late nomor"), hears(w("late", 174.5, 174.8)))
    assert out == t


def test_two_tries_heard_on_both_sides_of_a_pause_are_no_echo():
    # IMG_6440: "Sebelum 2026 | Sebelum 2026 mau berakhir": in one go Whisper hears it once
    t = take([w("2026", 0.95, 3.2), w("2026", 3.3, 4.2), w("mau", 4.3, 4.4)])
    heard = hears(w("2026", 0.95, 1.7))
    assert flat(drop_echoes(t, Fits("2026 mau"), heard)[0]) == ["2026", "mau"]
    out, _ = drop_echoes(t, Fits("2026 mau"), heard, said_twice=[(0.94, 4.22)])
    assert out == t


def loud(*parts: tuple[float, float], until: float) -> list[float]:
    return [
        -15.0 if any(a <= k * 0.05 < b for a, b in parts) else -60.0
        for k in range(round(until / 0.05))
    ]


# IMG_6440: "hasilnya | Lebih | lebih bervolume": the first "Lebih" was not written down
HOLE = take([w("hasilnya", 105.0, 105.6)], [w("Lebih", 107.6, 107.9), w("bervolume", 108.0, 108.6)])
HOLE_LEVELS = loud((105.0, 105.6), (106.4, 107.1), (107.6, 108.6), until=110)


def fill(t: dict, levels: list[float], *words: dict):
    return fill_holes(t, hears(*words), levels, 0.05, -35.0)


def test_speech_without_words_is_heard_again():
    out, report = fill(
        HOLE,
        HOLE_LEVELS,
        w("hasilnya", 105.0, 105.6),
        w("lebih", 106.5, 107.0, 0.8),
        w("lebih", 107.6, 107.9),
        w("bervolume", 108.0, 108.6),
    )
    assert flat(out) == ["hasilnya", "lebih", "Lebih", "bervolume"]
    assert report == [{"s": 106.4, "e": 107.1, "heard": "lebih"}]
    new = out["segments"][0]["words"][1]
    assert (new["s"], new["e"], new["ws"], new["we"]) == (106.5, 107.0, 106.5, 107.0)
    assert out["n_words"] == 4


def test_whispers_stock_phrases_over_noise_are_not_words():
    for text in ("Terima kasih.", "Selamat menikmati", "Terima kasih telah menonton!"):
        ws = [w(x, 106.4 + k * 0.2, 106.6 + k * 0.2, 0.99) for k, x in enumerate(text.split())]
        out, _ = fill(HOLE, HOLE_LEVELS, *ws)
        assert out == HOLE, text


def test_half_a_stock_phrase_in_the_hole_is_not_a_word_either():
    # "Terima" lands before the hole, "kasih." in it
    out, _ = fill(
        HOLE, HOLE_LEVELS, w("Terima", 106.0, 106.3, 0.9), w("kasih.", 106.5, 107.0, 0.99)
    )
    assert out == HOLE


def test_an_unsure_word_needs_the_retry_to_back_it():
    out, _ = fill(HOLE, HOLE_LEVELS, w("koak", 106.5, 107.0, 0.65))
    assert out == HOLE
    out, _ = fill(HOLE, HOLE_LEVELS, w("lebih", 106.5, 107.0, 0.65))
    assert "lebih" in flat(out)


def test_a_sure_new_phrase_is_written_down():
    # IMG_6382: "Ini nomor 02." had no words at all
    t = take([w("ombre.", 51.7, 52.0)], [w("Dan", 60.0, 60.2)])
    out, _ = fill(
        t,
        loud((51.7, 52.0), (55.2, 57.1), (60.0, 60.2), until=62),
        w("Ini", 55.2, 55.6, 0.97),
        w("nomor", 55.7, 56.2, 0.97),
        w("02.", 56.3, 57.0, 0.97),
    )
    assert flat(out) == ["ombre.", "Ini", "nomor", "02.", "Dan"]


def test_a_found_word_does_not_stick_to_the_one_before():
    # 6452: "kalian cewek | salah": heard as "cewek-salah", written as "-salah"
    t = take([w("cewek", 46.5, 46.8)], [w("kalau", 48.5, 48.8)])
    levels = loud((46.5, 46.8), (47.2, 47.7), (48.5, 48.8), until=50)
    out, _ = fill(t, levels, w("-salah", 47.2, 47.7, 0.97))
    assert flat(out) == ["cewek", "salah", "kalau"]


def test_sound_that_has_its_words_is_not_listened_to():
    calls: list = []
    t = take([w("hasilnya", 105.0, 105.6)])
    out, _ = fill_holes(
        t, lambda a, b: calls.append((a, b)) or [], loud((104.95, 105.7), until=110), 0.05, -35.0
    )
    assert out == t and calls == []


def test_speech_before_the_first_word_goes_first():
    t = take([w("kalian", 2.0, 2.4)])
    out, _ = fill(
        t, loud((0.5, 1.4), (2.0, 2.4), until=4), w("Kalau", 0.5, 0.8), w("kalian", 0.8, 1.3)
    )
    assert flat(out) == ["Kalau", "kalian", "kalian"]


def test_a_first_try_found_in_a_hole_is_not_taken_for_an_echo(monkeypatch):
    # IMG_6353: "Untuk | Untuk olahraga": the first one had no word; once found, it stays
    from autoeditaff import align, media, transcribe

    t0 = take([w("Untuk", 76.9, 77.1), w("olahraga", 77.2, 77.8)])
    once = hears(w("Untuk", 76.3, 76.7), w("olahraga", 77.2, 77.8))

    class Sound(Fits):
        def align(self, t):
            return t

    class Lis:
        def __init__(self, wav, cfg):
            pass

        def __call__(self, a, b):
            return once(a, b)

        def close(self):
            pass

    monkeypatch.setattr(transcribe, "transcribe", lambda wav, cfg, product=None: t0)
    monkeypatch.setattr(transcribe, "Listener", Lis)
    monkeypatch.setattr(align, "listen", lambda wav: Sound("untuk olahraga"))
    monkeypatch.setattr(
        media, "audio_levels", lambda wav: loud((76.3, 76.8), (76.9, 77.8), until=80)
    )
    t = transcribe.hear(
        "a.wav", {"relisten": {"min_word": 1.5, "pad": 1.5, "min_p": 0.5}}, silence_db=-35
    )
    assert flat(t) == ["Untuk", "Untuk", "olahraga"]


def test_a_take_is_transcribed_without_echoes_and_holes(monkeypatch):
    from autoeditaff import align, media, transcribe

    said = [
        w("bisa", 60.9, 61.1),
        w("langsung", 61.2, 61.6),
        w("beli", 61.7, 61.9),
        w("Ini", 65.2, 65.6),
        w("nomor", 65.7, 66.2),
        w("02.", 66.3, 67.0),
    ]

    class Sound(Fits):
        def align(self, t):
            return t

    class Lis:
        def __init__(self, wav, cfg):
            pass

        def __call__(self, a, b):
            return hears(*said)(a, b)

        def close(self):
            pass

    monkeypatch.setattr(transcribe, "transcribe", lambda wav, cfg, product=None: ECHO)
    monkeypatch.setattr(transcribe, "Listener", Lis)
    monkeypatch.setattr(align, "listen", lambda wav: Sound("bisa langsung beli"))
    monkeypatch.setattr(
        media, "audio_levels", lambda wav: loud((60.9, 61.9), (65.2, 67.0), until=70)
    )
    t = transcribe.hear(
        "a.wav", {"relisten": {"min_word": 1.5, "pad": 1.5, "min_p": 0.5}}, silence_db=-35
    )
    assert flat(t) == ["bisa", "langsung", "beli", "Ini", "nomor", "02."]
    assert [r["text"] for r in t["echoes"]] == ["Langsung"]
    assert [r["heard"] for r in t["filled"]] == ["Ini nomor 02."]
