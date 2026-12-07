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


def fake_steps(monkeypatch, heard: list[dict]):
    from autoeditaff import align, transcribe

    aligned: list = []
    monkeypatch.setattr(transcribe, "transcribe", lambda wav, cfg, product=None: IMG_6375)
    monkeypatch.setattr(align, "align_transcript",
                        lambda t, wav: aligned.append(flat(t)) or {**t, "aligned": True})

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
