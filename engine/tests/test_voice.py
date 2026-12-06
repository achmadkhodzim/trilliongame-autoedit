from pathlib import Path

from autoeditaff import render, voice

CFG = {"mode": "auto", "strength_db": 24, "auto_gap_db": 40, "min_quiet": 1.0}


def _levels(n: int, voice_hops: range, loud: float, quiet: float) -> list[float]:
    return [loud if i in voice_hops else quiet for i in range(n)]


def test_profile_measures_voice_and_the_noise_between_words():
    # 0.05 s hops: speech 1.0-3.0 s at -20 dB, everything else -55 dB (an AC hum)
    lv = _levels(100, range(20, 60), -20.0, -55.0)
    p = voice.noise_profile(lv, [{"w": "halo", "s": 1.0, "e": 3.0}])
    assert p["voice_db"] == -20.0
    assert p["noise_db"] == -55.0
    assert p["gap_db"] == 35.0
    assert p["quiet_sec"] >= 1.5


def test_profile_keeps_away_from_word_edges():
    # breaths and fades right next to a word must not count as background noise
    lv = _levels(100, range(20, 60), -20.0, -70.0)
    lv[19] = lv[60] = -30.0
    p = voice.noise_profile(lv, [{"w": "halo", "s": 1.0, "e": 3.0}])
    assert p["noise_db"] == -70.0


def test_profile_without_enough_quiet_has_no_noise_reading():
    lv = _levels(40, range(0, 40), -20.0, -55.0)
    p = voice.noise_profile(lv, [{"w": "halo", "s": 0.0, "e": 2.0}])
    assert p["noise_db"] is None and p["gap_db"] is None


def test_off_never_cleans_and_always_always_cleans():
    noisy = {"voice_db": -20.0, "noise_db": -50.0, "gap_db": 30.0, "quiet_sec": 5.0}
    clean = {"voice_db": -20.0, "noise_db": -75.0, "gap_db": 55.0, "quiet_sec": 5.0}
    assert voice.decide({**CFG, "mode": "off"}, noisy)[0] is False
    assert voice.decide({**CFG, "mode": "always"}, clean)[0] is True


def test_auto_cleans_only_when_the_background_is_close_to_the_voice():
    noisy = {"voice_db": -20.0, "noise_db": -53.0, "gap_db": 33.0, "quiet_sec": 5.0}
    clean = {"voice_db": -20.0, "noise_db": -75.0, "gap_db": 55.0, "quiet_sec": 5.0}
    assert voice.decide(CFG, noisy)[0] is True
    assert voice.decide(CFG, clean)[0] is False


def test_auto_leaves_it_alone_when_it_cannot_measure():
    unknown = {"voice_db": -20.0, "noise_db": None, "gap_db": None, "quiet_sec": 0.2}
    on, why = voice.decide(CFG, unknown)
    assert on is False and why


def test_old_templates_without_the_section_stay_off():
    assert voice.decide({}, {"gap_db": 10.0, "noise_db": -30.0})[0] is False


TPL = {
    "output": {"width": 1080, "height": 1920, "video_codec": "h264_nvenc", "nvenc_preset": "p6",
               "cq": 21, "max_bitrate": "10M", "audio_bitrate": "192k", "loudnorm": True},
    "cta": {"dim": 0.45}, "captions": {},
    "bgm": {"volume_db": -18, "duck_ratio": 8, "fade_out": 1.5},
}


CROP = {"w": 1080, "h": 1920, "x": 0, "y": 0}


def _edl(bgm: bool = False) -> dict:
    return {
        "source": "take.mov", "source_info": {"has_audio": True}, "output": {"fps": 30},
        "segments": [{"role": "main", "src": [1.0, 2.0], "crop": CROP},
                     {"role": "main", "src": [3.0, 4.5], "crop": CROP}],
        "duration": 2.5, "cta": {"enabled": False, "duration": 0}, "captions": None,
        "bgm": "music.mp3" if bgm else None,
    }


def _inputs(args: list[str]) -> list[str]:
    return [args[i + 1] for i, a in enumerate(args) if a == "-i"]


def test_render_without_clean_voice_takes_sound_from_the_video():
    args, graph = render.build_command(_edl(), TPL, Path("."), Path("o.mp4"))
    assert _inputs(args) == ["take.mov", "take.mov"]
    assert "[0:a]" in graph and "[1:a]" in graph


def test_render_with_clean_voice_takes_each_cut_from_the_clean_track():
    args, graph = render.build_command(_edl(bgm=True), TPL, Path("."), Path("o.mp4"),
                                       audio="voice_clean.wav")
    assert _inputs(args) == [
        "take.mov", "voice_clean.wav", "take.mov", "voice_clean.wav", "music.mp3"]
    # each clean cut is trimmed at the same time as its picture
    i = args.index("voice_clean.wav")
    assert args[i - 5:i] == ["-ss", "1.000", "-t", "1.000", "-i"]
    assert "[0:v]" in graph and "[1:a]" in graph and "[2:v]" in graph and "[3:a]" in graph
    assert "[0:a]" not in graph and "[4:a]aformat" in graph
