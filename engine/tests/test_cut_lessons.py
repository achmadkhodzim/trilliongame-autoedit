"""Cuts the user undid by hand, with the cuts the user judged right beside them: the rules
must tell them apart (IMG numbers in the comments; times rounded)."""

from autoeditaff.retakes import plan_rules, restarts, stutters

CFG = {"use_llm": False}


def say(line: str, step: float = 0.2) -> list[dict]:
    """Words 0.2 s long; "|1.5" is a pause of 1.5 s."""
    out, t = [], 0.0
    for x in line.split():
        if x.startswith("|"):
            t += float(x[1:])
            continue
        out.append({"w": x, "s": round(t, 3), "e": round(t + step - 0.02, 3), "p": 0.95})
        t += step
    return out


def cut(line: str) -> str:
    """The words the rules alone cut from this line."""
    words = say(line)
    plan = plan_rules({"segments": [{"words": words}]}, "", {}, CFG)
    gone = {s["i"] for s in plan["stutters"]} | set(plan["word_drops"])
    for r in plan["restarts"]:
        gone |= set(range(r["i0"], r["i1"] + 1))
    for d in plan["drops"]:
        gone |= {i for i, w in enumerate(words) if d["start"] <= w["s"] and w["e"] <= d["end"]}
    return " ".join(words[i]["w"] for i in sorted(gone))


def test_a_word_that_ends_one_sentence_and_opens_the_next_is_no_stutter():
    for line in (
        "cobain yang satu ini. Ini linknya sudah ada",  # 6363, 6366, 6369, 6372, 6411
        "cobain yang satu ini Ini linknya sudah ada",  # 6371, 6375: no full stop heard
        "tidur jadi pas. |0.1 Pas bangun juga",  # 6360
        "mulai tipis |0.46 ini |0.46 ini linknya sudah",
    ):  # 6440
        assert stutters(say(line)) == [], line


def test_a_whole_word_is_no_fragment_of_the_next():
    assert stutters(say("sunscreen yang pas. Pasti kalian pernah")) == []  # 6360
    assert len(stutters(say("wangi pa parfum ini"))) == 1


def test_a_closing_word_before_a_pause_stays():
    assert cut("seprotin aja ke wajah |0.6 tuh |5.6 Jadi kalau misal tuh kalian mau beli") == ""


def test_a_word_said_twice_for_effect_is_no_stutter():
    assert stutters(say("yang botolan botolan kayak gini")) == []  # 6335
    assert stutters(say("wanginya cantik, cantik banget")) == []  # 6449


def test_a_word_tried_again_is_still_a_stutter():
    for line, n in (
        ("jadi aku aku suka banget", 1),
        ("ketemu sama aroma |0.9 aroma mawar", 1),
        ("Jadinya |1.9 Jadinya kecium kayak", 1),
        ("kalau kalau misalnya mau", 1),
    ):
        assert len(stutters(say(line))) == n, line


def test_two_parallel_phrases_without_a_pause_are_no_restart():
    for line in (
        "lagi ada harga promo Jangan sampai kehabisan Jangan sampai kelewatan Langsung beli",
        "punya dua sisi Ada yang panjang dan ada yang pendek Dan kegunaannya beda",  # 6440
        "sama sekali Aman dipakai untuk daily ataupun dipakai untuk acara",  # 6412
        "Jadi selain sudah bisa melindungi wajah dari matahari, sudah bisa merawat wajah",
        "wanginya tuh makin enak makin enak makin enak |0.9 Nah jadi",  # 6451
        "di bagian sini sudah ada sisi yang pendek Dan sebelahnya sini sudah ada sisi yang panjang",
    ):  # 6443
        assert restarts(say(line)) == [], line


def test_a_phrase_started_again_after_a_pause_is_still_a_restart():
    for line in (
        "di wajah |7.5 Dan kalau wajah kalian |0.4 Dan kalau wajah kering Kalian wajib",
        "manis |4.1 Terus ketemu sama aroma Salah |3.2 Terus ketemu sama aroma mawar",
        "mengandung kolagen |3 Kalau mau sambil mencerahkan |1.2 Kalau mau sambil "
        "mencerahkan wajah Cobain",
    ):
        assert restarts(say(line)), line


def test_items_of_a_list_are_no_retake():
    for line in (
        "sesuaikan. |4.7 Ada yang 25 mili |1.2 Ada yang 40 mili |0.8 Dan ada yang 100 mili",
        "white cast. |4.4 Nggak bikin kering, nggak bikin berminyak, tapi nyaman banget",
        "dipakai siang, gak bikin pusing, gak bikin enek, dipakai pagi juga seger",
        "Dan ini kalau ditambahkan 07 sebagai inner ombre. |4.7 Ini nomor 14. |3.8 "
        "Dan ini kalau ditambahkan 08 untuk inner ombre. |4.3 Dan terakhir",
    ):  # 6382
        assert cut(line) == "", line


def test_a_number_held_up_on_its_own_stays():
    assert cut("deh di bibir. |5.5 13 |3.7 14 |5.5 15 |3.6 16 |5.1 dan bonus ini nomor 16") == ""


def test_a_finished_line_between_two_tries_stays():
    # 6371: "Karena dia tuh sudah bisa meng... | Kalau punya wajah yang kering, wajib banget
    # cobain yang ini. Karena dia tuh sudah bisa bikin wajah ...": only the first try goes
    gone = cut(
        "ini cocok. |1 Karena dia tuh sudah bisa meng... |7.1 Kalau punya wajah kering, "
        "wajib banget cobain yang Barrier ini. Karena dia tuh sudah bisa bikin wajah lembap"
    )
    assert "wajib" not in gone and "meng..." in gone


def test_a_try_called_off_is_a_retake_even_with_other_numbers():
    # 6358: "... SPF-nya 50 plus PA-nya... | Ulangin. | Semua sunscreen ini sudah di SPF 40"
    gone = cut(
        "oke. |0.6 semua sunscreen ini ya SPF-nya 50 plus PA-nya... |2.2 Ulangin. |1.1 "
        "Semua sunscreen ini ya SPF-nya sudah di 40 semua"
    )
    assert gone.startswith("semua sunscreen ini")


def test_every_salah_is_cut_also_when_said_again_later():
    # 6426: the second "salah" made the first a "maybe a retake", and so it stayed in
    gone = cut(
        "kotaknya cakep banget, |0.5 salah. |2 di dalamnya ada kartu ucapan, |0.5 salah. "
        "|2 pokoknya buat hadiah juga cocok."
    )
    assert gone == "salah. salah."


def test_the_try_called_off_with_salah_goes_with_it():
    # 6442: "Salah." went, the try before it stayed and opened the video
    for line, gone in (
        ("biasanya maskara itu... |0.7 Salah. |0.4 Kalau biasanya mascara tuh cuma untuk",
         "biasanya maskara itu... Salah."),
        ("Ini tuh tipis. |0.5 Terus warnanya cakep |0.4 salah |0.6 terus warnanya bagus banget",
         "Terus warnanya cakep salah"),
    ):
        assert cut(line) == gone, line


def test_a_line_before_salah_that_is_not_tried_again_stays():
    for line in (
        "Teksturnya ringan banget. |0.5 Salah. |0.6 Harganya juga murah banget loh",
        "warnanya bagus banget |6 Salah. |0.6 warnanya bagus buat kalian",  # long before it
        "jangan salah pilih ya. |0.4 Jangan sampai kehabisan",
    ):
        assert cut(line) in ("", "Salah."), line


def test_the_retake_prompt_carries_the_lessons_of_2026_12_15():
    from autoeditaff.retakes import PROMPT

    for lesson in ("paling lengkap dan lancar", '"Aduh" yang diikuti pujian',
                   "Percobaan pertama yang menggantung", "Nomor shade yang sama disebut dua kali",
                   '"uh", "hmm"'):
        assert lesson in PROMPT


# IMG_6520 (V0155, redone 2026-12-15): "... untuk suaminya dari sekarang | linknya sudah aku
# di bawah langsung dari sekarang deh" -- the restart rule took the call to action for a
# first try because "dari sekarang" came twice (the second "dari" mumbled, p .13)
CLOSING = [("untuk", 77.94, 78.1, 0.99), ("suaminya", 78.14, 78.48, 1.0),
           ("dari", 78.56, 78.88, 0.99), ("sekarang", 78.94, 79.5, 1.0),
           ("linknya", 79.9, 80.06, 0.92), ("sudah", 80.1, 80.24, 0.83),
           ("aku", 80.24, 80.3, 0.67), ("di", 80.38, 80.44, 0.05), ("bawah", 80.48, 80.72, 1.0),
           ("langsung", 80.74, 81.0, 0.99), ("dari", 81.12, 81.26, 0.13),
           ("sekarang", 81.28, 81.58, 1.0), ("deh", 81.62, 81.78, 0.99)]


def test_a_call_to_action_the_retry_leaves_out_is_no_first_try():
    words = [{"w": w, "s": s, "e": e, "p": p} for w, s, e, p in CLOSING]
    plan = plan_rules({"segments": [{"words": words}]}, "", {}, CFG)
    gone = set()
    for r in plan["restarts"]:
        gone |= set(range(r["i0"], r["i1"] + 1))
    assert not gone & {4, 8}  # "linknya", "bawah"
