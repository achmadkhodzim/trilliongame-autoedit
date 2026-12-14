"""The second ear (MMS, letters only) is asked about suspect words: a word Whisper is unsure
of, or a stock phrase, where the ear hears no letter at all was never said."""

from autoeditaff.ear import letter_times
from autoeditaff.relisten import drop_ghosts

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


def noisy(until: float) -> list[float]:
    """Sound all through: music, handling, a fan; the level alone tells nothing."""
    return [-25.0] * int(until / HOP)


class Ear:
    """Letters heard at these times; records what it was asked."""

    def __init__(self, *times: float) -> None:
        self.times, self.asked = times, []

    def __call__(self, a: float, b: float) -> int:
        self.asked.append((a, b))
        return sum(a <= t < b for t in self.times)


def test_letters_are_where_a_new_letter_starts():
    # frames: blank, "a", "a", blank, "|", "b", blank, "b"  (0 = blank, 9 = word gap)
    assert letter_times([0, 1, 1, 0, 9, 2, 0, 2], blank=0, skip={9}, start=10.0) == [
        10.02, 10.1, 10.14]


# IMG_6493: "... aku di bawah deh | Terima kasih." over the noise after the last line;
# the level hears sound, the ear hears no letter
THANKS = take(
    [w("di", 88.5, 88.6), w("bawah", 88.7, 89.0), w("deh", 89.1, 89.3)],
    [w("Terima", 89.7, 91.16, 0.69), w("kasih.", 91.2, 91.5, 0.99)],
)


def test_a_stock_phrase_the_ear_does_not_hear_was_never_said():
    ear = Ear(88.5, 88.55, 88.7, 88.8, 89.1)
    out, report = drop_ghosts(THANKS, noisy(95), HOP, -35, ear=ear)
    assert flat(out) == ["di", "bawah", "deh"]
    assert report == [{"text": "Terima kasih.", "s": 89.7, "e": 91.5}]


def test_a_stock_phrase_the_ear_hears_stays():
    ear = Ear(89.8, 90.0, 90.3, 91.25, 91.4)
    out, _ = drop_ghosts(THANKS, noisy(95), HOP, -35, ear=ear)
    assert out == THANKS


def test_an_unsure_word_the_ear_does_not_hear_was_never_said():
    # IMG_6520: "dari sekarang deh | selamat menikmati" at the end, over room noise
    t = take([w("deh", 81.0, 81.2), w("dipotong", 81.9, 82.5, 0.27)])
    out, report = drop_ghosts(t, noisy(85), HOP, -35, ear=Ear(81.05))
    assert flat(out) == ["deh"]
    assert report == [{"text": "dipotong", "s": 81.9, "e": 82.5}]


def test_a_hum_is_sound_not_a_ghost():
    # IMG_6481: "lihat deh | hmm | bekas jerawat": the user kept the hum; it has no letters
    t = take([w("deh", 39.0, 39.15), w("hmm", 39.2, 40.26, 0.06), w("bekas", 40.3, 40.6)])
    out, _ = drop_ghosts(t, noisy(42), HOP, -35, ear=Ear(39.0, 40.35))
    assert out == t


def test_a_word_whisper_is_sure_of_is_not_asked_about():
    # V0169: a quiet first try "halus tenang" the ear misses; Whisper was sure of it
    t = take([w("halus", 26.22, 26.46, 0.81), w("tenang", 26.52, 26.74, 0.83)])
    ear = Ear()
    out, _ = drop_ghosts(t, noisy(30), HOP, -35, ear=ear)
    assert out == t and ear.asked == []


def test_without_the_ear_the_level_rule_alone_decides():
    out, report = drop_ghosts(THANKS, noisy(95), HOP, -35, ear=lambda a, b: None)
    assert out == THANKS and report == []


def test_a_take_is_checked_by_the_second_ear(monkeypatch):
    from autoeditaff import align, media, transcribe

    class Sound:
        def align(self, t):
            return t

        def fit(self, words, a, b):
            return 0.0

    class Lis:
        def __init__(self, wav, cfg):
            pass

        def __call__(self, a, b):
            return []

        def close(self):
            pass

    class FakeEar(Ear):
        closed = False

        def __init__(self, wav, cfg):
            super().__init__(88.5, 88.55, 88.7, 88.8, 89.1)

        def close(self):
            FakeEar.closed = True

    monkeypatch.setattr(transcribe, "transcribe", lambda wav, cfg, product=None: THANKS)
    monkeypatch.setattr(transcribe, "Listener", Lis)
    monkeypatch.setattr(transcribe, "Ear", FakeEar)
    monkeypatch.setattr(align, "listen", lambda wav: Sound())
    monkeypatch.setattr(media, "audio_levels", lambda wav: noisy(95))
    t = transcribe.hear(
        "a.wav", {"relisten": {"min_word": 1.5, "pad": 1.5, "min_p": 0.5}}, silence_db=-35
    )
    assert flat(t) == ["di", "bawah", "deh"]
    assert t["ghosts"] == [{"text": "Terima kasih.", "s": 89.7, "e": 91.5}]
    assert FakeEar.closed


def test_the_ear_is_off_when_the_model_is_not_downloaded():
    from autoeditaff.ear import Ear as Real

    ear = Real("a.wav")
    assert ear(1.0, 2.0) is None and ear.model is None
