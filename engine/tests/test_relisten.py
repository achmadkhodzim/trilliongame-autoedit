"""A word stretched over seconds hides speech Whisper skipped: listen to that stretch again."""

from autoeditaff.relisten import relisten

CFG = {"min_word": 1.5, "pad": 1.5, "min_p": 0.5}


def w(text: str, s: float, e: float, p: float = 0.95) -> dict:
    return {"w": text, "s": s, "e": e, "p": p}


def take(*words: dict) -> dict:
    return {"n_words": len(words), "n_segments": 1,
            "segments": [{"start": words[0]["s"], "end": words[-1]["e"],
                          "text": " ".join(x["w"] for x in words), "words": list(words)}]}


def flat(t: dict) -> list[str]:
    return [x["w"] for s in t["segments"] for x in s["words"]]


# IMG_6375: "... juga cocok banget kalau misalnya kalian mau melindungi paparan" (first try,
# cut short), a pause, then "cocok banget kalau ..." again. Whisper wrote it down once and
# the aligner stretched "cocok" from the first try to the second.
IMG_6375 = take(w("aminonya", 17.94, 18.36), w("juga", 18.44, 18.68), w("cocok", 18.78, 22.4),
                w("banget", 22.44, 22.64), w("kalau", 22.68, 22.8))
HEARD_6375 = [w("aminonya", 17.82, 18.26), w("juga,", 18.26, 18.5), w("cocok", 18.6, 19.04),
              w("banget", 19.04, 19.18), w("kalau", 19.18, 19.34), w("misalnya", 19.34, 19.6),
              w("kalian", 19.6, 19.84), w("mau", 19.84, 19.96), w("melindungi", 19.96, 20.34),
              w("paparan", 20.34, 20.66), w("cocok", 21.92, 22.34), w("banget", 22.34, 22.54),
              w("kalau", 22.54, 22.7)]


def listener(heard: list[dict], calls: list | None = None):
    def listen(a: float, b: float) -> list[dict]:
        if calls is not None:
            calls.append((a, b))
        return [x for x in heard if a <= x["s"] and x["e"] <= b]
    return listen


def test_the_skipped_first_try_is_written_into_the_transcript():
    calls: list = []
    out, report = relisten(IMG_6375, listener(HEARD_6375, calls), CFG)
    assert flat(out) == ["aminonya", "juga", "cocok", "banget", "kalau", "misalnya", "kalian",
                         "mau", "melindungi", "paparan", "cocok", "banget", "kalau"]
    assert calls == [(17.28, 23.9)]  # the stretched word with 1.5 s on each side
    assert report == [{"word": "cocok", "s": 18.78, "e": 22.4,
                       "heard": "cocok banget kalau misalnya kalian mau melindungi paparan cocok"}]


def test_the_new_words_keep_the_times_they_were_heard_at_and_the_counts_follow():
    out, _ = relisten(IMG_6375, listener(HEARD_6375), CFG)
    words = out["segments"][0]["words"]
    assert words[2] == {"w": "cocok", "s": 18.6, "e": 19.04, "p": 0.95, "ws": 18.6, "we": 19.04}
    assert words[10]["s"] == 21.92
    assert out["n_words"] == 13
    assert out["segments"][0]["text"].startswith("aminonya juga cocok banget kalau misalnya")


def test_a_long_word_over_a_plain_pause_stays_as_it_is():
    t = take(w("oke", 1.0, 1.3), w("Sekarang.", 1.4, 4.0))
    out, report = relisten(t, listener([w("oke", 1.0, 1.3), w("Sekarang.", 1.4, 1.9)]), CFG)
    assert out == t
    assert report == []


def test_words_heard_in_the_stretch_that_miss_the_long_word_are_not_trusted():
    # Whisper makes things up over noise ("Terima kasih"): the long word must be among them
    t = take(w("oke", 1.0, 1.3), w("Sekarang.", 1.4, 4.0))
    heard = [w("Terima", 2.0, 2.4), w("kasih", 2.4, 2.8)]
    out, report = relisten(t, listener(heard), CFG)
    assert out == t and report == []


def test_unsure_hearing_is_not_used():
    heard = [{**x, "p": 0.3} for x in HEARD_6375]
    out, report = relisten(IMG_6375, listener(heard), CFG)
    assert out == IMG_6375 and report == []


def test_normal_words_are_not_listened_to_again():
    t = take(w("oke", 1.0, 1.3), w("sip", 1.4, 2.8))
    calls: list = []
    out, _ = relisten(t, listener([], calls), CFG)
    assert calls == [] and out == t


def test_words_spread_over_segments_are_spliced_in_the_right_one():
    t = {"n_words": 3, "n_segments": 2,
         "segments": [{"start": 0.0, "end": 1.0, "text": "halo", "words": [w("halo", 0.2, 0.8)]},
                      IMG_6375["segments"][0]]}
    out, _ = relisten(t, listener(HEARD_6375), CFG)
    assert flat(out)[:4] == ["halo", "aminonya", "juga", "cocok"]
    assert out["segments"][0]["words"] == [w("halo", 0.2, 0.8)]
    assert out["n_words"] == 14


def test_a_neighbour_heard_again_at_the_edge_is_not_doubled():
    heard = [*HEARD_6375[:-2], w("banget", 22.38, 22.5)]  # mid 22.44: right where "banget" is
    out, _ = relisten(IMG_6375, listener(heard), CFG)
    assert flat(out)[-3:] == ["cocok", "banget", "kalau"]


# IMG_6440: "Sebelum 2026 | 1.5 s | Sebelum 2026 mau berakhir": Whisper writes the phrase
# once, "2026" spreads over the pause, and hearing the whole stretch again still joins the
# two tries ("2026 mau berakhir, mau berakhir"). Only the part after the pause, heard on its
# own, has the second try, and only the part before it shows how far the first one went.
IMG_6440 = take(w("Sebelum", 0.6, 0.9), w("2026", 0.94, 4.22), w("mau", 4.24, 4.34),
                w("berakhir", 4.36, 4.72), w("aku", 4.78, 4.9))
WHOLE_6440 = [w("Sebelum", 0.5, 0.9), w("2026", 0.9, 1.7), w("mau", 3.3, 3.9),
              w("berakhir,", 3.9, 4.2), w("aku", 4.8, 4.9)]
BEFORE_6440 = [w("Sebelum", 0.5, 0.95), w("2026", 0.95, 1.7)]
AFTER_6440 = [w("Sebelum", 2.8, 3.55), w("2026", 3.55, 4.08), w("mau", 4.2, 4.34),
              w("berakhir", 4.34, 4.7)]


def sound(*parts: tuple[float, float], until: float = 8.0) -> list[float]:
    """Levels per 0.05 s: loud inside the parts, quiet elsewhere."""
    return [-20.0 if any(a <= k * 0.05 < b for a, b in parts) else -60.0
            for k in range(round(until / 0.05))]


def by_window(whole: list[dict], before: list[dict], after: list[dict],
              calls: list | None = None, mid: float = 2.5):
    """Listening to one side of the pause (at `mid`) hears something else than to all of it."""
    def listen(a: float, b: float) -> list[dict]:
        if calls is not None:
            calls.append((a, b))
        return before if b < mid + 0.7 else after if a > mid - 0.7 else whole
    return listen


def test_a_second_try_behind_a_pause_is_heard_on_its_own():
    levels = sound((0.6, 1.7), (2.45, 2.6), (3.25, 6.0))  # a click in the middle of the pause
    out, report = relisten(IMG_6440, by_window(WHOLE_6440, BEFORE_6440, AFTER_6440), CFG,
                           levels, 0.05, -40.0)
    assert flat(out) == ["Sebelum", "2026", "Sebelum", "2026", "mau", "berakhir", "aku"]
    assert report[0]["heard"] == "2026 Sebelum 2026"


def test_the_first_try_is_written_the_way_it_fits_the_sound_best():
    # IMG_6371: cut off at the pause Whisper mishears the end ("papanan sinamat"); hearing it
    # all it gets it right. In IMG_6440 it is the other way round.
    t = take(w("melindungi", 34.2, 34.7), w("wajah", 34.78, 38.62), w("dari", 38.7, 38.8))
    whole = [w("melindungi", 34.2, 34.7), w("wajah", 34.7, 35.1), w("sinar", 35.5, 35.8),
             w("matahari", 35.8, 36.2)]
    before = [w("melindungi", 34.2, 34.7), w("wajah", 34.7, 35.1), w("sinamat", 35.5, 36.0)]
    after = [w("Kalau", 37.6, 37.8), w("wajah", 38.4, 38.6), w("dari", 38.65, 38.8)]
    levels = sound((34.0, 35.95), (37.65, 40.0), until=40.0)
    listen = by_window(whole, before, after, mid=36.8)

    def fit(words, a, b):
        return -1.0 if [x["w"] for x in words] == ["wajah", "sinar", "matahari"] else -9.0

    out, report = relisten(t, listen, CFG, levels, 0.05, -40.0, fit)
    assert flat(out) == ["melindungi", "wajah", "sinar", "matahari", "Kalau", "wajah", "dari"]
    assert report[0]["both"] is True


def test_a_word_said_once_after_a_noise_is_not_doubled():
    # IMG_6391: a blip, a pause, then "03": nothing was said before the pause
    t = take(w("nomor", 61.0, 61.5), w("03", 61.84, 64.7), w("ini", 64.8, 65.0))
    heard = [w("nomor", 61.0, 61.5), w("03", 64.05, 64.6), w("ini", 64.8, 65.0)]
    levels = sound((61.0, 61.5), (61.7, 62.0), (64.05, 65.0), until=68.0)
    listen = by_window(heard, heard[:1], heard[1:], mid=63)
    out, report = relisten(t, listen, CFG, levels, 0.05, -40.0)
    assert out == t and report == []


def test_the_word_after_the_pause_is_not_written_twice():
    # IMG_6383: "untuk | 2 s | Nah yang aku pakai": hearing it all, "Nah" starts right before
    # the pause and ends behind it; heard from the pause on it is there again
    t = take(w("aku", 8.7, 8.9), w("pakai,", 8.98, 13.44), w("ini", 13.6, 13.7))
    whole = [w("aku", 8.7, 8.9), w("pakai", 8.95, 9.2), w("ini", 9.2, 9.4), w("untuk", 10.0, 10.5),
             w("Nah", 10.5, 12.9), w("yang", 12.9, 13.0), w("pakai", 13.2, 13.4),
             w("ini", 13.6, 13.7)]
    after = [w("Nah", 12.6, 12.9), w("yang", 12.9, 13.0), w("pakai", 13.1, 13.4),
             w("ini", 13.6, 13.7)]
    levels = sound((8.0, 10.65), (12.9, 16.0), until=16.0)
    out, _ = relisten(t, by_window(whole, whole[:4], after, mid=11.8), CFG, levels, 0.05, -40.0)
    assert flat(out) == ["aku", "pakai", "ini", "untuk", "Nah", "yang", "pakai", "ini"]


def test_a_word_heard_across_the_pause_was_said_once():
    # IMG_6380: "Blossom Veil | 16 Peony Glam", "16" written right after "Veil"
    t = take(w("Veil", 191.7, 192.0), w("16", 192.1, 199.04), w("Peony", 199.1, 199.4))
    whole = [w("Veil", 191.7, 192.0), w("16.", 192.1, 198.6), w("Peony", 199.0, 199.4)]
    after = [w("16.", 198.1, 198.9), w("Peony", 199.0, 199.4)]
    levels = sound((191.0, 192.2), (198.4, 201.0), until=202.0)
    out, report = relisten(t, by_window(whole, whole[:1], after, mid=195.3), CFG,
                           levels, 0.05, -40.0)
    assert out == t and report == []


def test_what_is_made_up_after_the_pause_changes_nothing():
    made_up = [w("Terima", 3.3, 3.6), w("kasih", 3.6, 4.0)]
    levels = sound((0.6, 1.7), (3.25, 6.0))
    out, _ = relisten(IMG_6440, by_window(WHOLE_6440, BEFORE_6440, made_up), CFG,
                      levels, 0.05, -40.0)
    assert "Terima" not in flat(out)


def test_a_stretch_without_a_pause_is_heard_once():
    calls: list = []
    relisten(IMG_6440, by_window(WHOLE_6440, BEFORE_6440, AFTER_6440, calls), CFG,
             sound((0.0, 8.0)), 0.05,
             -40.0)
    assert len(calls) == 1


def fake_steps(monkeypatch, heard: list[dict]):
    from autoeditaff import align, transcribe

    aligned: list = []
    monkeypatch.setattr(transcribe, "transcribe", lambda wav, cfg, product=None: IMG_6375)

    class Sound:
        def align(self, t):
            aligned.append(flat(t))
            return {**t, "aligned": True}

        def fit(self, words, a, b):  # what is written is what the sound says
            return float(len(words))

    monkeypatch.setattr(align, "listen", lambda wav: Sound())

    class Fake:
        closed = False

        def __init__(self, wav, cfg):
            pass

        def __call__(self, a, b):
            return listener(heard)(a, b)

        def close(self):
            Fake.closed = True
    monkeypatch.setattr(transcribe, "Listener", Fake)
    return aligned, Fake


def test_hearing_a_take_aligns_again_after_words_were_added(monkeypatch):
    from autoeditaff import transcribe

    aligned, fake = fake_steps(monkeypatch, HEARD_6375)
    t = transcribe.hear("a.wav", {"align": True, "relisten": CFG})
    assert len(aligned) == 2 and "paparan" in aligned[1]
    assert t["relistened"][0]["word"] == "cocok"
    assert fake.closed


def test_hearing_a_clean_take_aligns_once(monkeypatch):
    from autoeditaff import transcribe

    aligned, _ = fake_steps(monkeypatch, [])
    t = transcribe.hear("a.wav", {"align": True, "relisten": CFG})
    assert len(aligned) == 1 and t["relistened"] == []


def test_relisten_switched_off(monkeypatch):
    from autoeditaff import transcribe

    aligned, _ = fake_steps(monkeypatch, HEARD_6375)
    t = transcribe.hear("a.wav", {"align": True})
    assert len(aligned) == 1 and "relistened" not in t


# IMG_6391: "03" stretched over 61.84-64.70. Its sound: a 0.3 s blip at 61.70 and the
# word itself at 64.05-65.00 (the part the reviewer put back on the timeline).
HOP = 0.05


def levels(loud: list[tuple[float, float]], until: float = 70.0) -> list[float]:
    return [-20.0 if any(a <= k * HOP < b for a, b in loud) else -60.0
            for k in range(int(until / HOP))]


def test_a_stretched_word_moves_to_its_longest_sound():
    from autoeditaff.relisten import fit_to_sound

    t = take(w("01", 55.08, 55.58), w("03", 61.84, 64.7), w("Dan", 75.82, 75.98))
    out, moved = fit_to_sound(t, levels([(55.1, 55.6), (61.7, 61.95), (64.05, 65.0)]), HOP,
                              -35, 1.5)
    assert out["segments"][0]["words"][1] == {"w": "03", "s": 64.05, "e": 64.7, "p": 0.95}
    assert moved == [{"word": "03", "s": 61.84, "e": 64.7, "to": [64.05, 64.7]}]


def test_a_drawn_out_word_stays_where_it_is():
    from autoeditaff.relisten import fit_to_sound

    t = take(w("Haiii", 1.0, 2.8))
    out, moved = fit_to_sound(t, levels([(1.0, 1.9), (2.0, 2.8)]), HOP, -35, 1.5)
    assert out == t and moved == []  # a 0.1 s dip in a drawn-out word is not a gap


def test_normal_words_are_left_alone_and_silence_changes_nothing():
    from autoeditaff.relisten import fit_to_sound

    t = take(w("oke", 1.0, 1.3), w("Sekarang", 1.4, 4.0))
    assert fit_to_sound(t, levels([(1.0, 1.3)]), HOP, -35, 1.5) == (t, [])
    out, _ = fit_to_sound(take(w("oke", 1.0, 1.3)), levels([(5.0, 6.0)]), HOP, -35, 1.5)
    assert out["segments"][0]["words"][0]["s"] == 1.0


def test_hearing_a_take_fits_stretched_words_to_their_sound(monkeypatch):
    from autoeditaff import media, transcribe

    fake_steps(monkeypatch, [])
    monkeypatch.setattr(transcribe, "transcribe", lambda wav, cfg, product=None: take(
        w("01", 55.08, 55.58), w("03", 61.84, 64.7), w("Dan", 75.82, 75.98)))
    monkeypatch.setattr(media, "audio_levels",
                        lambda wav: levels([(55.1, 55.6), (61.7, 61.95), (64.05, 65.0)]))
    t = transcribe.hear("a.wav", {"align": True, "relisten": CFG}, silence_db=-35)
    assert t["segments"][0]["words"][1]["s"] == 64.05
    assert t["refit"][0]["word"] == "03"


def test_a_click_is_not_mistaken_for_the_word():
    from autoeditaff.relisten import fit_to_sound

    # "selamat" over 64.1-73.4: the voice is under the silence level, one 0.05 s click is not
    t = take(w("selamat", 64.1, 73.42))
    assert fit_to_sound(t, levels([(68.3, 68.35)]), HOP, -35, 1.5) == (t, [])
    t = take(w("Eh,", 23.62, 26.0))  # sound only right at its end: no 0-length word
    assert fit_to_sound(t, levels([(25.95, 27.0)]), HOP, -35, 1.5) == (t, [])


# IMG_6442: "kalau misalnya sudah dipakai sudah tebel (salah) | 0.9 s | Nah kalau sudah dipakai
# dan kelihatannya": Whisper joined the two tries, "misalnya" is only in the first one.
IMG_6442 = take(w("kalau", 54.4, 54.76), w("misalnya", 54.76, 57.82), w("sudah", 57.94, 58.1),
                w("dipakai", 58.12, 58.48))
HEARD_6442 = [w("kalau", 54.3, 54.4), w("misalnya", 54.4, 54.6), w("sudah", 54.6, 54.8),
              w("dipakai", 54.8, 55.5), w("sudah", 55.5, 55.8), w("tebel", 55.8, 56.4),
              w("Nah", 56.8, 57.7), w("kalau", 57.7, 57.8), w("sudah", 57.8, 58.0),
              w("dipakai", 58.0, 58.5)]


def likes(best: str):
    def fit(words, a, b):
        return -1.0 if " ".join(x["w"] for x in words) == best else -9.0
    return fit


def test_two_tries_joined_into_one_line_are_both_written():
    fit = likes("kalau misalnya sudah dipakai sudah tebel Nah kalau sudah")
    levels = sound((54.2, 56.7), (57.65, 60.0), until=62.0)
    out, report = relisten(IMG_6442, listener(HEARD_6442), CFG, levels, 0.05, -40.0, fit)
    assert " ".join(flat(out)) == \
        "kalau misalnya sudah dipakai sudah tebel Nah kalau sudah dipakai"
    assert report[0]["heard"] == "misalnya sudah dipakai sudah tebel Nah kalau"


def test_joined_tries_that_do_not_fit_the_sound_change_nothing():
    levels = sound((54.2, 56.7), (57.65, 60.0), until=62.0)
    out, report = relisten(IMG_6442, listener(HEARD_6442), CFG, levels, 0.05, -40.0,
                           likes("kalau misalnya sudah"))
    assert out == IMG_6442 and report == []
