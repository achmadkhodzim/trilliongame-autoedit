"""Words Whisper writes that were never said: a drawn-out word cut in two on a seam
("ngalis. | alis") and words made up over silence ("Hai", a closing "Terima kasih.")."""

from autoeditaff.relisten import drop_echoes, drop_ghosts

HOP = 0.05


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


def loud(*parts: tuple[float, float], until: float) -> list[float]:
    return [-20.0 if any(a <= k * HOP < b for a, b in parts) else -55.0
            for k in range(int(until / HOP))]


# IMG_6534 (V0169): "setelah ngaliiis" — Whisper ended one piece on "ngalis." and began the
# next with the rest of the long "iiis" as "alis"; the cut then took "alis" for a false start
# and clipped the real end of the word
SPLIT = take(
    [w("setelah", 23.28, 23.62), w("ngalis.", 23.64, 23.82, 0.97)],
    [w("alis", 23.82, 24.18, 0.52), w("halus", 26.22, 26.46, 0.81)],
)


def test_a_drawn_out_word_cut_on_a_seam_is_one_word():
    out, report = drop_echoes(
        SPLIT,
        Fits("setelah ngalis halus"),
        hears(w("setelah", 23.28, 23.62), w("ngalis", 23.64, 24.18), w("halus", 26.22, 26.46)),
    )
    assert flat(out) == ["setelah", "ngalis.", "halus"]
    assert report == [{"text": "alis", "s": 23.64, "e": 24.18}]


def test_the_whole_word_stays_even_when_whisper_was_surer_of_the_piece():
    t = take([w("ngalis.", 23.64, 23.82, 0.4)], [w("alis", 23.82, 24.18, 0.9)])
    out, _ = drop_echoes(t, Fits("ngalis"), hears(w("ngalis", 23.64, 24.18)))
    assert flat(out) == ["ngalis."]


def test_a_piece_said_again_on_its_own_stays():
    # IMG_6488: "kayak gini? | Ini tuh": both said; Whisper hearing it in one go writes both
    t = take(
        [w("kayak", 10.0, 10.2), w("gini?", 10.25, 10.5)],
        [w("Ini", 10.5, 10.62), w("tuh", 10.66, 10.8)],
    )
    heard = hears(w("kayak", 10.0, 10.2), w("gini", 10.25, 10.5), w("ini", 10.5, 10.62))
    out, report = drop_echoes(t, Fits("kayak gini tuh"), heard)
    assert out == t and report == []


def test_a_piece_after_a_pause_is_a_new_word():
    # "badan. | Dan": with a breath between them they are two sounds, so two words
    t = take([w("badan.", 5.0, 5.4)], [w("Dan", 5.7, 5.85), w("juga", 5.9, 6.1)])
    out, _ = drop_echoes(t, Fits("badan juga"), hears(w("badan", 5.0, 5.4)))
    assert out == t


def test_a_short_piece_is_no_split():
    # "dipakai | ai": two letters say too little to call it the end of the word
    t = take([w("dipakai", 3.0, 3.4)], [w("ai", 3.4, 3.6), w("lagi", 3.7, 3.9)])
    out, _ = drop_echoes(t, Fits("dipakai lagi"), hears(w("dipakai", 3.0, 3.6)))
    assert out == t


# V0169 again: "lebih kokoh | Hai Nih lihat" and "kalian pakai | Hai yang aku pakai": a 1.3 s
# "Hai" over silence at the start of a piece, which Whisper itself gives 5 %
GHOST = take(
    [w("lebih", 38.82, 39.0), w("kokoh", 39.02, 39.5)],
    [w("Hai", 39.52, 40.86, 0.05), w("Nih", 40.86, 40.98, 0.46), w("lihat", 41.0, 41.26)],
)
# the level says "kokoh" sounds until 39.55, one bin into the ghost
GHOST_LEVELS = loud((38.8, 39.55), (40.85, 41.3), until=45)


def test_a_word_over_silence_whisper_is_unsure_of_was_never_said():
    out, report = drop_ghosts(GHOST, GHOST_LEVELS, HOP, -35)
    assert flat(out) == ["lebih", "kokoh", "Nih", "lihat"]
    assert out["n_words"] == 4
    assert report == [{"text": "Hai", "s": 39.52, "e": 40.86}]


def test_a_closing_thank_you_over_silence_was_never_said():
    # V0169 ends "keburu kehabisan | Terima kasih." with nothing said after "kehabisan"
    t = take(
        [w("keburu", 76.66, 76.9), w("kehabisan", 76.94, 77.48)],
        [w("Terima", 77.94, 78.38, 0.73), w("kasih.", 78.4, 78.68, 1.0)],
    )
    out, report = drop_ghosts(t, loud((76.6, 77.55), until=80), HOP, -35)
    assert flat(out) == ["keburu", "kehabisan"]
    assert len(out["segments"]) == 1
    assert report == [{"text": "Terima kasih.", "s": 77.94, "e": 78.68}]


def test_a_thank_you_that_was_said_stays():
    t = take([w("Terima", 5.0, 5.3, 0.9), w("kasih", 5.3, 5.6, 0.9)])
    out, report = drop_ghosts(t, loud((5.0, 5.6), until=8), HOP, -35)
    assert out == t and report == []


def test_a_soft_word_whisper_is_sure_of_stays():
    # the level misses soft speech; a word Whisper is sure of is trusted
    t = take([w("gitu", 1.0, 1.3), w("ya", 1.4, 1.5, 0.9)])
    out, _ = drop_ghosts(t, loud((1.0, 1.3), until=3), HOP, -35)
    assert out == t


def test_an_unsure_word_with_sound_stays():
    t = take([w("Hai", 0.5, 0.8, 0.05), w("guys", 0.85, 1.1)])
    out, _ = drop_ghosts(t, loud((0.5, 1.1), until=3), HOP, -35)
    assert out == t


def test_a_take_is_transcribed_without_ghosts(monkeypatch):
    from autoeditaff import align, media, transcribe

    class Sound(Fits):
        def align(self, t):
            return t

    class Lis:
        def __init__(self, wav, cfg):
            pass

        def __call__(self, a, b):
            return hears(w("lebih", 38.82, 39.0), w("kokoh", 39.02, 39.5),
                         w("Nih", 40.86, 40.98), w("lihat", 41.0, 41.26))(a, b)

        def close(self):
            pass

    monkeypatch.setattr(transcribe, "transcribe", lambda wav, cfg, product=None: GHOST)
    monkeypatch.setattr(transcribe, "Listener", Lis)
    monkeypatch.setattr(align, "listen", lambda wav: Sound("lebih kokoh nih lihat"))
    monkeypatch.setattr(media, "audio_levels", lambda wav: GHOST_LEVELS)
    t = transcribe.hear(
        "a.wav", {"relisten": {"min_word": 1.5, "pad": 1.5, "min_p": 0.5}}, silence_db=-35
    )
    assert flat(t) == ["lebih", "kokoh", "Nih", "lihat"]
    assert t["ghosts"] == [{"text": "Hai", "s": 39.52, "e": 40.86}]


def test_a_short_soft_word_is_not_taken_for_a_ghost():
    # IMG_6264: "pokoknya tuh enak": 0.1 s under the silence level at 28 %; too short to tell
    # a soft word from nothing, and cutting it would clip speech
    t = take([w("pokoknya", 31.0, 31.5), w("tuh", 31.6, 31.7, 0.28), w("enak", 31.8, 32.1)])
    out, _ = drop_ghosts(t, loud((31.0, 31.5), (31.8, 32.1), until=34), HOP, -35)
    assert out == t


def test_every_split_in_a_take_is_checked():
    t = take(
        [w("setelah", 23.28, 23.62), w("ngalis.", 23.64, 23.82)],
        [w("alis", 23.82, 24.18, 0.52), w("lalu", 25.0, 25.2), w("dipakai", 25.3, 25.7)],
        [w("pakai", 25.7, 26.0, 0.5), w("lagi", 26.1, 26.3)],
    )
    said = hears(w("setelah", 23.28, 23.62), w("ngalis", 23.64, 24.18), w("lalu", 25.0, 25.2),
                 w("dipakai", 25.3, 26.0), w("lagi", 26.1, 26.3))
    out, _ = drop_echoes(t, Fits("setelah ngalis lalu dipakai lagi"), said)
    assert flat(out) == ["setelah", "ngalis.", "lalu", "dipakai", "lagi"]


# IMG_6515 (V0153): "... yang gold. | Hai | dan dapat" and "enggak salah | Hai dan dapat":
# a greeting over silence in the middle of a take, which Whisper gave 31 % and 59 %
def test_a_greeting_over_silence_is_a_ghost_however_sure_or_short():
    t = take(
        [w("yang", 43.44, 43.58), w("gold.", 43.64, 43.98)],
        [w("Hai", 43.98, 44.22, 0.31), w("dan", 53.48, 53.72), w("salah", 55.8, 56.0),
         w("Hai", 56.02, 57.26, 0.59), w("dan", 57.26, 57.4)],
    )
    levels = loud((43.4, 43.95), (53.45, 53.75), (55.8, 56.0), (57.2, 57.45), until=60)
    out, report = drop_ghosts(t, levels, HOP, -35)
    assert flat(out) == ["yang", "gold.", "dan", "salah", "dan"]
    assert [r["text"] for r in report] == ["Hai", "Hai"]


def test_a_greeting_that_was_said_stays():
    t = take([w("Hai", 0.5, 0.8, 0.4), w("guys", 0.85, 1.1)])
    out, _ = drop_ghosts(t, loud((0.5, 1.1), until=3), HOP, -35)
    assert out == t


# IMG_6527 (V0164): "juga. | adalah | Itu adalah deskripsi": a hole heard again as "adalah
# itu"; the aligner put the found "itu" against the real "Itu", one sound in two words
def test_a_word_found_in_a_hole_that_doubles_its_neighbour_is_written_once(monkeypatch):
    from autoeditaff import align, media, transcribe

    said = [w("juga", 11.0, 11.3), w("adalah", 12.3, 12.78), w("itu", 12.8, 12.9, 0.8),
            w("adalah", 13.5, 13.78), w("deskripsi", 13.8, 14.26)]
    t0 = take([w("juga.", 11.0, 11.3)],
              [w("Itu", 13.44, 13.5, 1.0), w("adalah", 13.5, 13.78), w("deskripsi", 13.8, 14.26)])

    class Sound(Fits):
        def align(self, t):  # the found "itu" lands against the real "Itu"
            for s in t["segments"]:
                s["words"] = [{**x, "s": 13.28, "e": 13.42} if x["w"] == "itu" else x
                              for x in s["words"]]
            return t

    class Lis:
        def __init__(self, wav, cfg):
            pass

        def __call__(self, a, b):
            return hears(*said)(a, b)

        def close(self):
            pass

    monkeypatch.setattr(transcribe, "transcribe", lambda wav, cfg, product=None: t0)
    monkeypatch.setattr(transcribe, "Listener", Lis)
    monkeypatch.setattr(align, "listen", lambda wav: Sound("juga adalah itu adalah deskripsi"))
    monkeypatch.setattr(media, "audio_levels",
                        lambda wav: loud((11.0, 11.3), (12.3, 12.9), (13.3, 14.3), until=16))
    t = transcribe.hear(
        "a.wav", {"relisten": {"min_word": 1.5, "pad": 1.5, "min_p": 0.5}}, silence_db=-35
    )
    assert flat(t) == ["juga.", "adalah", "Itu", "adalah", "deskripsi"]
    assert [r["text"] for r in t["echoes"]] == ["itu"]
