"""Retake / false-start / stutter / blooper removal at transcript level.

1. Split words into short clauses (punctuation, pauses, max length).
2. Cheap rules: immediate word repeats ("aku aku", "karena Karena") and cut-off word
   fragments ("pa parfum") drop the earlier copy.
3. Hints: a clause whose wording is restarted by one of the next few clauses is a likely
   retake (the earlier attempt).
4. The local LLM sees the numbered clauses + hints and returns which clauses to drop,
   keeping the last complete attempt. Scenes are never reordered: we only delete.
"""

from __future__ import annotations

import difflib
import re
from typing import Any

from .llm import LLMError, chat_json
from .trim import all_words

_PUNCT = re.compile(r"[.,!?]$")
_SENT_END = re.compile(r"(?<!\.\.)[.!?]$")  # "meng..." trails off: not an end
_BLOOPER = re.compile(r"\b(eh|eeh|ehh|bentar|sebentar|ulang|ulangi|sorry|sori|"
                      r"wkwk\w*|haha\w*|hehe\w*|astaga|aduh|mana sih|kok gak|"
                      r"gak keliatan|nggak keliatan|gimana ya|apa ya)\b", re.I)
# Ordinary words in real sentences ("jangan salah pilih"); bloopers only in tiny clauses.
_SOFT_BLOOPER = re.compile(r"\b(salah|maaf|lupa)\b", re.I)
# Thinking aloud ("apalagi ya", "apa sih" | 5 s |): a blooper only as all that was said; in
# a line it is a question to the viewer ("apa sih bedanya?") or "especially" ("apalagi buat").
_THINKING = re.compile(r"^\W*(apa sih|apa lagi ya|apalagi ya|apa namanya)\W*$", re.I)
_STOP = {"yang", "ini", "itu", "aku", "kalian", "tuh", "nih", "dan", "di", "ke", "dari", "ya",
         "jadi", "terus", "tapi", "kan", "sih", "deh", "gitu", "juga", "banget", "untuk", "buat"}
# small words a tongue trips over ("aku aku", "kalau kalau"), besides the ones in _ENDERS
_SMALL = (_STOP | {"kalau", "kalo", "bisa", "mau", "sampai", "lagi", "sudah", "udah", "cocok",
                   "karena", "kayak", "ada", "pa", "sama", "dengan", "atau", "lebih"})
# words that carry nothing when they open a line after a pause ("oke kalian bisa cium ...")
_FILLER = {"oke", "okay", "ok", "nah", "hmm", "hm", "em", "emm", "ya"}
_CLOSING = {"sekarang", "checkout"}
# words that end a clause in speech: said twice in a row, the first ends one line and the second
# opens or colours the next ("... yang satu ini | ini linknya", "enak banget | banget enaknya")
_ENDERS = {"ini", "itu", "banget", "juga", "gitu", "deh", "ya", "nih", "sih", "kan", "tuh", "aja",
           "sekali"}
_TAILS = _ENDERS - {"ini", "itu"}  # ... and that never open one
_SALAH = re.compile(r"^(salah|alah|eh|aduh)\b", re.I)  # "salah": the talent calls a try off
_CTA = re.compile(r"\b(beli|keranjang|checkout|amankan|link\w*|promo\w*|diskon|cek|klik)\b",
                  re.I)


def _is_blooper(text: str) -> bool:
    return bool(_BLOOPER.search(text) or _THINKING.match(text)
                or (_SOFT_BLOOPER.search(text) and len(text.split()) <= 3))


def after_closing(words: list[dict[str, Any]], gap: float = 2.5,
                  max_words: int = 12) -> list[int]:
    """Words said after the take is over: the closing line ends on "... dari sekarang", a long
    pause, then a few words with no call to action (practising the product name, "apa
    tung?", whisper hearing a last "Sekarang." over the silence). Indices to cut."""
    for i in range(max(1, len(words) - max_words), len(words)):
        if (words[i]["s"] - words[i - 1]["e"] >= gap and _n(words[i - 1]["w"]) in _CLOSING
                and not any(_CTA.search(w["w"]) for w in words[i:])):
            return list(range(i, len(words)))
    return []


def _chat(cfg: dict[str, Any], system: str, user: str, schema: dict[str, Any],
          ) -> tuple[Any, str]:
    """(answer, who answered). provider "claude-cli" asks Claude on the user's plan and
    falls back to the `fallback` config (the local model) when that fails."""
    if cfg.get("provider") == "claude-cli":
        from . import claude_cli

        who = f"claude-cli:{cfg.get('model', 'sonnet')}"
        try:
            return claude_cli.chat_json(cfg, system, user, schema), who
        except LLMError as e:
            if not cfg.get("fallback"):
                raise
            fb = cfg["fallback"]
            return (chat_json({**fb, "think": cfg.get("think", True)}, system, user, schema),
                    f"{fb.get('model')} (Claude unavailable: {str(e)[:120]})")
    return chat_json(cfg, system, user, schema), str(cfg.get("model"))


def _n(w: str) -> str:
    return re.sub(r"[^\w-]", "", w.lower())


def clauses(words: list[dict[str, Any]], pause: float = 0.35,
            max_words: int = 14) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    cur: list[int] = []
    for i, w in enumerate(words):
        if cur and (w["s"] - words[i - 1]["e"] > pause or len(cur) >= max_words):
            out.append(cur)
            cur = []
        cur.append(i)
        if _PUNCT.search(w["w"]):
            out.append(cur)
            cur = []
    if cur:
        out.append(cur)
    return [{"id": k, "w0": c[0], "w1": c[-1], "start": words[c[0]]["s"],
             "end": words[c[-1]]["e"], "text": " ".join(words[i]["w"] for i in c)}
            for k, c in enumerate(out)]


STUTTER_PAUSE = 0.35  # s; GUESS: a shorter gap is the normal seam between two words


def stutters(words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Word indexes to drop: immediate repeats and cut-off fragments of the next word."""
    drops = []
    for i in range(len(words) - 1):
        a, b = _n(words[i]["w"]), _n(words[i + 1]["w"])
        if not a or "-" in words[i + 1]["w"]:
            continue
        gap = words[i + 1]["s"] - words[i]["e"]
        if i + 2 < len(words) and _n(words[i + 2]["w"]) in ("nya", "-nya"):
            continue  # reduplication whisper split up: "creamy creamy nya" = creamy-creamy-nya
        # a repeat after a pause is a second try ("ketemu sama aroma | aroma mawar"), also
        # across 3 s unless the first one ends a sentence. Without a pause only a small
        # word is stuttered ("aku aku"): "botolan botolan", "cantik, cantik" are meant, and a
        # word that ends a clause ("ini. Ini linknya") belongs to two lines. Of the repeats
        # the user put back by hand, every one was of these two sorts.
        if a == b and a not in _ENDERS and not _SENT_END.search(words[i]["w"]) and (
                STUTTER_PAUSE <= gap < 3.0 or (gap < STUTTER_PAUSE and a in _SMALL)):
            drops.append({"i": i, "kind": "repeat", "text": words[i]["w"]})
        elif 1 <= len(a) <= 4 and len(b) > len(a) + 1 and b.startswith(a) and gap < 0.6 \
                and not _SENT_END.search(words[i]["w"]):
            drops.append({"i": i, "kind": "fragment", "text": words[i]["w"]})
    return drops


def _lead_in_len(norm: list[str], words: list[dict[str, Any]], i: int, j: int) -> int:
    """Filler words before the 2-word match said in both tries ("cocok juga nih kalau ... |
    juga nih kalau ..."): they belong to the retry, the first try's copies go with the
    dropped span. How many there are."""
    b = 0
    while (b < j - i - 1 and i - b > 0 and norm[i - b - 1] == norm[j - b - 1]
           and not _PUNCT.search(words[i - b - 1]["w"])
           and not _PUNCT.search(words[j - b - 1]["w"])):
        b += 1
    return b


def _shared_len(norm: list[str], i: int, j: int) -> int:
    """Length of the opening both tries share from the 2-word match on (at most the whole
    first try): what follows it is what gets compared, not what follows the first 2 words."""
    m = 2
    while i + m < j and j + m < len(norm) and norm[i + m] == norm[j + m]:
        m += 1
    return m


def _list_items(words: list[dict[str, Any]], span: list[int], i: int, j: int, m: int) -> bool:
    """"mau kulitnya kuning langsat, mau kulitnya yang sawo matang,": list items, when the
    retry's item also ends on a comma within about the same length and differs after the
    opening ("teksturnya ringan, teksturnya ringan banget," is the first try said again
    whole: a restart). Also when both name a number and not the same one ("ada yang 25 mili |
    ada yang 40 mili")."""
    first = [d for k in span for d in _digits(words[k]["w"])]
    again = [d for w in words[j:j + len(span)] for d in _digits(w["w"])]
    if first and again and first[:1] != again[:1]:
        return True
    return (words[span[-1]]["w"].rstrip().endswith(",") and i + m < j
            and any(words[k]["w"].rstrip().endswith(",")
                    for k in range(j, min(len(words), j + len(span) + 1))))


def _finished_line(words: list[dict[str, Any]], norm: list[str], span: list[int], i: int,
                   m: int, late_pause: float) -> bool:
    """"Sudah bisa mengeksfoliasi ... gentle | 2.4 s | Bahkan sudah bisa ...": the first line
    went on past the opening, then after a long pause the speaker said something else before
    the opening again: the line was done, not abandoned ("ringan banget | 2.4 s | teksturnya
    ringan banget", "... dari | 2 s | oke kalian bisa cium" are still retries: no new content
    word after the pause). A blooper there ("eh mana sih", "gak keliatan", "apa namanya")
    keeps it a restart."""
    late = [k for k in span[1:] if words[k]["s"] - words[k - 1]["e"] > late_pause]
    if not late or late[-1] <= i + m:
        return False
    tail = range(late[-1], span[-1] + 1)
    return (not _is_blooper(" ".join(words[k]["w"] for k in tail))
            and any(norm[k] and norm[k] not in _STOP and norm[k] not in _FILLER for k in tail))


def _goes_on_alike(words: list[dict[str, Any]], norm: list[str], span: list[int], i: int,
                   j: int, b: int, m: int, mumble_p: float, min_content: int) -> bool:
    """The second try picks up the first: "kalian bisa sniff aja dari / kalian bisa cium aja
    dari". A phrase said again ("beli dari sekarang mumpung ... aku amankan dari sekarang")
    goes on differently: not a restart. A short span ("kalian bisa sniff") is a restart
    anyway."""
    if len(span) <= 4:
        return True
    # a first try repeated for half its length is a restart whatever follows, when the shared
    # opening has enough content words (not "jadi ini memang patut ..."); the opening counts
    # the filler words found before the 2-word match too. A first try said again all but its
    # last word trailed off ("Ini untuk yang Warm Spring nomor, | ini untuk yang Warm
    # Spring."): a restart as well
    shared = norm[i - b:i + m]
    if 2 * len(shared) >= len(span) and (sum(t not in _STOP for t in shared) >= min_content
                                         or len(shared) >= len(span) - 1):
        return True
    # fillers ("tuh", "yang") follow anything: only content words count
    after1 = set(norm[i + m:min(j, i + m + 3)]) - _STOP
    after2 = set(norm[j + m:j + m + 3]) - _STOP
    if after1 & after2:
        return True
    return min(words[k].get("p", 1.0) for k in span) < mumble_p


def _mumbled_retry(words: list[dict[str, Any]], i: int, j: int, m: int, pause: float,
                   mumble_p: float) -> bool:
    """The retry's repeated opening is mumbled (a word below mumble_p). Whisper is unsure of
    the first word after a silence ("Ini adalah cushion yang | 1.4 s | ini(p .05) adalah
    cushion yang ..."): not a mumble when the whole first try is said again. A retry that
    goes on differently ("kalian bisa sniff ... | 1.8 s | kalian(p .06) bisa cium") opens on
    a real mumble."""
    unsure_first = words[j]["s"] - words[j - 1]["e"] > pause and i + m >= j
    opening = [j + 1] if unsure_first else [j, j + 1]
    return min(words[k].get("p", 1.0) for k in opening) < mumble_p


def _broke_off(words: list[dict[str, Any]], span: list[int], j: int, m: int,
               mumble_p: float) -> bool:
    """A sign that the first try was given up: a pause before the second try, a longer one
    inside either opening, "salah", a mumbled word, or a first try of 4 words or more said
    again. Without one the phrases are parallel: "jangan sampai kehabisan, jangan sampai
    kelewatan", "ada yang panjang dan ada yang pendek". Of the restarts the user judged right
    3 in 50 had no such sign, of the ones put back by hand 10 in 13."""
    def gap(k: int) -> float:
        return words[k]["s"] - words[k - 1]["e"] if k < len(words) else 0.0

    return (gap(span[-1] + 1) >= 0.35 or any(gap(k) >= 0.55 for k in (*span[1:], j, j + 1, j + 2))
            or any(_SALAH.search(words[k]["w"]) for k in span)
            or m >= max(4, len(span) - 1)
            or min(words[k].get("p", 1.0) for k in (*span, j, j + 1)) < mumble_p)


def restarts(words: list[dict[str, Any]], window: int = 10, pause: float = 0.7,
             mumble_p: float = 0.15, late_pause: float = 1.5,
             min_content: int = 3) -> list[dict[str, Any]]:
    """Mid-sentence restarts: "kalian bisa sniff aja dari part kalian bisa cium aja ..."
    The speaker repeats a 2-word opening within `window` words; drop the abandoned span.
    If the repeated opening is itself mumbled (word probability < mumble_p) or trails off
    into a long pause before the continuation, it belongs to the blooper too: drop it and
    everything up to where the good take resumes ("until"). A first try that went on past
    the opening and is picked up after a pause over `late_pause` s with a new content word
    is a finished line."""
    out = []
    norm = [_n(w["w"]) for w in words]
    taken: set[int] = set()
    for j in range(2, len(words) - 1):
        big = norm[j:j + 2]
        if not all(big) or all(t in _STOP for t in big) or big[0] == big[1]:
            continue
        for i in range(max(0, j - window), j - 1):
            if norm[i:i + 2] != big or words[j]["s"] - words[i]["s"] >= 6.0:
                continue
            b = _lead_in_len(norm, words, i, j)
            span = list(range(i - b, j - b))
            if any(_SENT_END.search(words[k]["w"]) for k in span):
                break  # a finished sentence in between: new sentence, not a restart
            m = _shared_len(norm, i, j)
            if set(norm[i:j]) == set(big) and words[j]["s"] - words[j - 1]["e"] < STUTTER_PAUSE:
                break  # "makin enak makin enak": said for effect
            if not _broke_off(words, span, j, m, mumble_p):
                break
            if (_list_items(words, span, i, j, m) or taken.intersection(span)
                    or _finished_line(words, norm, span, i, m, late_pause)):
                break
            if not _goes_on_alike(words, norm, span, i, j, b, m, mumble_p, min_content):
                continue
            # a call to action the retry leaves out was a line, not a first try ("... dari
            # sekarang | linknya sudah aku di bawah langsung dari sekarang deh", IMG_6520)
            said = {k for k in span if _CTA.search(words[k]["w"])}
            if any(norm[k] not in norm[j:j + window] for k in said):
                break
            r: dict[str, Any] = {"i0": i - b, "i1": j - b - 1, "kind": "restart"}
            if j + 2 < len(words) and (
                    _mumbled_retry(words, i, j, m, pause, mumble_p)
                    or words[j + 2]["s"] - words[j + 1]["e"] > pause):
                # both tries go; the first copy of a lead-in ("oke jadi | aku pakai jadi aku
                # pakai |") stays, as before the backward extension
                span = list(range(i, j + 2))
                r.update(i0=i, i1=j + 1, until=words[j + 2]["s"])
            taken.update(span)
            out.append({**r, "text": " ".join(words[k]["w"] for k in span)})
            break
    return out


def _content(text: str) -> list[str]:
    return [t for t in (_n(x) for x in text.split()) if t and t not in _STOP]


def _retried(c: dict[str, Any], later: list[dict[str, Any]]) -> bool:
    """True when the clause is only filler words, or a content word comes again just after."""
    mine = set(_content(c["text"]))
    if not mine:
        return True
    return any(mine & set(_content(x["text"])) for x in later)


def _digits(text: str) -> list[str]:
    return re.findall(r"\d+", text)


def _other_item(cl: list[dict[str, Any]], i: int, j: int) -> bool:
    """Clauses i and j are two items of a list, not two tries: "Ada yang 25 mili | Ada yang 40
    mili" (other numbers), "nggak bikin kering, nggak bikin berminyak" (a comma, no pause,
    another end). Not when the talent trailed off or called it off in between ("PA-nya... |
    ulangin")."""
    a, b = cl[i], cl[j]
    if any(c["text"].rstrip().endswith("..") or _is_blooper(c["text"])
           or any(_SALAH.search(x) for x in c["text"].split()) for c in cl[i:j]):
        return False
    na, nb = _digits(a["text"]), _digits(b["text"])
    if na and nb:
        return na != nb
    ea, eb = (_n(x["text"].split()[-1]) for x in (a, b))
    return a["text"].rstrip().endswith(",") and b["start"] - a["end"] < 0.35 and ea != eb


def retake_hints(cl: list[dict[str, Any]], look: int = 4) -> list[dict[str, Any]]:
    hints = []
    for i, a in enumerate(cl):
        ca = _content(a["text"])
        if not ca:
            continue
        for j, b in enumerate(cl[i + 1:i + 1 + look], i + 1):
            cb = _content(b["text"])
            if not cb:
                continue
            if len(cb) < len(ca) and _SENT_END.search(a["text"]):
                continue  # a finished sentence is not redone by a shorter scrap ("lain dan")
            ratio = difflib.SequenceMatcher(None, ca, cb).ratio()
            head = len(ca) >= 1 and ca[:2] == cb[:2]
            if ratio >= 0.5 or head:
                ra = [_n(x) for x in a["text"].split()][:2]
                rb = [_n(x) for x in b["text"].split()][:2]
                # Strong: restarts with the same two opening words right after (CapCut ref:
                # "Mumpung harganya lagi promo nih. / Mumpung harganya lagi turun ...").
                strong = (len(ra) == 2 and ra == rb and b["start"] - a["end"] < 4.0
                          and any(t not in _STOP for t in ra) and not _other_item(cl, i, j))
                hints.append({"earlier": a["id"], "later": b["id"], "ratio": round(ratio, 2),
                              "strong": strong})
                break
    return hints


def _same(a: str, b: str) -> bool:
    """Same word, allowing whisper's spelling drift on short words ("why" / "way")."""
    return a == b or (len(a) >= 3 and len(b) >= 3
                      and difflib.SequenceMatcher(None, a, b).ratio() >= 0.6)


def reopenings(cl: list[dict[str, Any]], min_words: int = 4,
               window: float = 15.0, next_words: int = 4,
               done_clauses: int = 2) -> list[dict[str, Any]]:
    """Whole-line retakes: a later clause starts with the same >= min_words opening (at least
    two content words) within `window` s, e.g. four tries at "way back home ini tipikal
    wangi ...". The earlier try and everything up to the next one is the failed attempt.
    Not a retake: an earlier take of >= done_clauses clauses that ends a sentence, when the
    `next_words` words after the retry's opening share no content word with it."""
    out = []
    for i, a in enumerate(cl):
        wa = [_n(x) for x in a["text"].split()]
        for j in range(i + 1, len(cl)):
            b = cl[j]
            if b["start"] - a["start"] > window:
                break
            # the retry's opening may run on into the next clause: a pause after its first
            # word ("cara | minumnya juga gampang") splits it
            wb = [_n(x) for c in cl[j:j + 3] for x in c["text"].split()][:len(wa)]
            m = 0
            while m < min(len(wa), len(wb)) and _same(wa[m], wb[m]):
                m += 1
            if m >= min_words and sum(t not in _STOP for t in wa[:m]) >= 2:
                if _other_item(cl, i, j):
                    continue
                # the earlier line was finished and the new one goes on about something else
                # ("Ini aku lagi mau pakai L'Oreal ... tahan lama. | Nih aku lagi mau pakai
                # Dishes nomor 601"): a new sentence with the same opening, not a retake. A
                # one-clause take ("... pakai Maybelline. | ... pakai L'Oreal") is a correction
                said = [_n(x) for c in cl[i:j] for x in c["text"].split()][m:]
                nxt = [_n(x) for c in cl[j:j + 3] for x in c["text"].split()][m:m + next_words]
                if (j - i >= done_clauses and _SENT_END.search(cl[j - 1]["text"])
                        and not (set(said) & set(nxt)) - _STOP - {""}):
                    continue
                out.append({"earlier": a["id"], "later": b["id"], "words": m})
                break
    return out


def called_off(words: list[dict[str, Any]], first: int, last: int, pause: float = 2.0,
               look: int = 12, skip: int = 2) -> list[int]:
    """The try right before a lone "salah" (words first..last), when it is said again right
    after it: "biasanya maskara itu... | Salah. | Kalau biasanya mascara tuh cuma ...". The
    new try may open with `skip` other words; at least two words in a row must come back, with
    two content words or the whole try. Indices to cut."""
    lo = first
    while lo > 0 and first - lo < look and words[lo]["s"] - words[lo - 1]["e"] < pause:
        lo -= 1
    if words[first]["s"] - words[first - 1]["e"] >= pause or lo == first:
        return []
    old = [_n(w["w"]) for w in words[:first]]
    new = [_n(w["w"]) for w in words[last + 1:last + 1 + skip + look]]
    for p in range(lo, first - 1):
        for o in range(min(skip + 1, len(new))):
            m = 0
            while p + m < first and o + m < len(new) and _same(old[p + m], new[o + m]):
                m += 1
            content = sum(t not in _STOP for t in old[p:p + m])
            if m >= 2 and (content >= 2 or (content and p + m == first)):
                return list(range(p, first))
    return []


SYSTEM = ("Kamu editor video affiliate TikTok/Shopee berbahasa Indonesia yang merapikan "
          "rekaman satu take, seperti editor CapCut profesional. Jawab hanya dalam JSON.")

PROMPT = """Produk: {product}
Di bawah ini transkrip video satu take, dipecah per klausa bernomor (detik mulai di depan).
Tugasmu: tentukan klausa mana yang DIBUANG supaya video terdengar lancar tanpa salah ucap.

Buang:
- retake: kalimat yang diulang karena salah ucap / diulang dari awal. Simpan SATU percobaan:
  yang paling lengkap dan lancar (biasanya yang terakhir), buang yang lain.
- false_start: kalimat yang terputus / ditinggalkan lalu dimulai ulang.
- blooper: "eh", "bentar", "salah", "ulang ya", tertawa, kata pengisi.
- crew: ngomong ke kru / orang di belakang kamera (manggil nama, minta geser, nanya), bukan
  ke penonton.
- repeat: frasa yang terucap dua kali berturut-turut tanpa menambah info.
Jangan buang kalimat yang hanya mirip tapi menambah informasi baru. Jangan buang klausa
penutup (CTA) yang lengkap. Kalau ragu, simpan.

Pelajaran dari koreksi editor (potongan seperti ini dulu salah dan dikembalikan):
- Retake hampir selalu ada tandanya: jeda sebelum diulang, kalimat menggantung, atau "salah"
  / "eh". Kalimat yang nyambung tanpa jeda bukan retake.
- Kalimat sejajar itu daftar, simpan semua: "nggak bikin kering, nggak bikin berminyak",
  "ada yang panjang dan ada yang pendek", "jangan sampai kehabisan, jangan sampai kelewatan".
- Ukuran, nomor shade dan harga yang berbeda itu isi baru: "ada yang 25 mili / ada yang 40
  mili", "ini nomor 14", atau angka yang berdiri sendiri saat shade ditunjukkan.
- Kata penutup lalu kalimat baru bukan pengulangan: "... yang satu ini. Ini linknya ...".
- "nah", "tuh", "gitu", "ini", "uh", "hmm" yang berdiri sendiri bukan blooper. Buang hanya
  kalau kalimatnya memang diulang sesudahnya.
- "Aduh" yang diikuti pujian ("Aduh enak banget", "Aduh ini sih mantep banget") itu reaksi,
  simpan. "Aduh" hanya blooper kalau diikuti salah ucap atau pengulangan.
- Percobaan pertama yang menggantung lalu kalimat yang sama dimulai lagi lebih lengkap itu
  false_start walau tanpa "salah": "Nyaman banget dipakai | Nyaman banget semuanya dipakai",
  "Aku bakal jelasin, | Aku bakal jelasin satu-satu". Buang yang menggantung, simpan yang
  lengkap. Jangan sampai dua versi kalimat yang sama tersisa di video.
- Nomor shade yang sama disebut dua kali ("nomor 02 | 02, ini warnanya ...") itu pengulangan:
  simpan sekali, yang paling jelas.
- Ajakan beli yang diucapkan lagi dengan kata lain di akhir video itu penegasan, simpan.
- Sesudah "salah", "eh salah" atau "ulangin", buang juga percobaan tepat sebelumnya.

Petunjuk otomatis (kemungkinan retake, belum pasti): {hints}

Klausa:
{lines}
"""


READ_BACK = """Produk: {product}
Di bawah ini transkrip video satu take per klausa. Klausa bertanda [BUANG] akan dipotong;
sisanya disambung jadi video. Potongannya banyak, jadi bacalah naskah yang tersisa seperti
penonton yang mendengar dan membaca teksnya.

Kembalikan klausa [BUANG] hanya kalau tanpa klausa itu naskahnya tidak masuk akal: kalimat
jadi terputus atau tidak nyambung, informasi produk hilang (nama, shade, ukuran, harga,
manfaat, cara pakai), atau ajakan beli hilang. Jangan kembalikan percobaan salah, blooper
atau pengulangan yang versi benarnya masih ada di naskah. Kalau naskahnya sudah utuh, jawab
daftar kosong.

Klausa:
{lines}
"""


def read_back_script(cl: list[dict[str, Any]], drop_ids: set[int], product: str,
              llm_cfg: dict[str, Any], cfg: dict[str, Any]) -> list[int]:
    """Clauses the LLM puts back after reading the script that is left (raises LLMError)."""
    lines = "\n".join(f"[{c['id']}] {'[BUANG] ' if c['id'] in drop_ids else ''}{c['text']}"
                      for c in cl)
    schema = {"type": "object", "properties": {
        "put_back": {"type": "array", "items": {"type": "integer"}},
        "reason": {"type": "string"}}, "required": ["put_back"]}
    res, _ = _chat({**llm_cfg, "think": cfg.get("think", True)}, SYSTEM,
                   READ_BACK.format(product=product, lines=lines), schema)
    return sorted({int(i) for i in res.get("put_back", []) if int(i) in drop_ids})


READ_ALL = """Produk: {product}
Ini naskah video satu take SETELAH dipotong, per klausa bernomor. Bagian di dalam ⟦n| ...⟧
dipotong (n = nomor potongan); sisanya disambung jadi video.
Baca naskah yang tersisa dari awal sampai akhir seperti penonton yang mendengar dan membaca
teksnya. Naskahnya harus utuh dan masuk akal.
1. put_back: nomor potongan yang harus dikembalikan karena tanpanya kalimat jadi terputus
   atau tidak nyambung, atau informasi produk (nama, shade, ukuran, harga, manfaat, cara
   pakai) atau ajakan beli hilang. Info yang hanya diucapkan di percobaan yang gagal (misalnya
   nama produk) dikembalikan juga, cukup potongan yang berisi info itu.
2. cut: sisa yang masih terdengar janggal di bagian yang TIDAK dipotong: kata menggantung
   dari kalimat yang ditinggalkan, percobaan gagal yang masih tersisa, atau dua versi kalimat
   yang sama. Sebutkan nomor klausa dan kata-katanya persis seperti tertulis (berurutan).
Jangan ubah yang sudah wajar, jangan potong ajakan beli. Kata yang sengaja diulang untuk
penekanan ("botolan botolan", "makin enak makin enak") dan "nah", "tuh", "uh", "hmm" yang
berdiri sendiri bukan sisa. Kalau naskahnya sudah utuh, jawab daftar kosong.

Naskah:
{lines}
"""


def _read_back_whole(words: list[dict[str, Any]], cl: list[dict[str, Any]],
                     plan: dict[str, Any], product: str, llm_cfg: dict[str, Any],
                     cfg: dict[str, Any]) -> dict[str, Any]:
    """Claude reads the cut script back: cut runs to put back and leftover words to cut, as
    word indexes (raises LLMError). Runs never cross a clause; a call to action is never
    cut, and when the cuts asked for add up to over `read_back_max_cut` s none is made."""
    idx = cut_words(plan, words)
    runs: list[list[int]] = []
    lines = []
    for c in cl:
        parts, prev = [], None
        for i in range(c["w0"], c["w1"] + 1):
            if i in idx:
                if prev != "cut":
                    runs.append([])
                    parts.append(f"⟦{len(runs)}|")
                runs[-1].append(i)
                prev = "cut"
            else:
                if prev == "cut":
                    parts[-1] += "⟧"
                prev = "kept"
            parts.append(words[i]["w"])
        if prev == "cut":
            parts[-1] += "⟧"
        lines.append(f"[{c['id']}] " + " ".join(parts))
    schema = {"type": "object", "properties": {
        "put_back": {"type": "array", "items": {"type": "integer"}},
        "cut": {"type": "array", "items": {"type": "object", "properties": {
            "clause": {"type": "integer"}, "text": {"type": "string"},
            "reason": {"type": "string"}}, "required": ["clause", "text"]}}},
        "required": ["put_back", "cut"]}
    res, who = _chat({**llm_cfg, "think": cfg.get("think", True)}, SYSTEM,
                     READ_ALL.format(product=product, lines="\n".join(lines)), schema)
    back = sorted({i for n in res.get("put_back", []) if 1 <= int(n) <= len(runs)
                   for i in runs[int(n) - 1]})
    left = idx - set(back)
    byid = {c["id"]: c for c in cl}
    cut: set[int] = set()
    for x in res.get("cut", []):
        c = byid.get(x.get("clause"))
        want = [_n(t) for t in str(x.get("text", "")).split() if _n(t)]
        if c is None or not want:
            continue
        here = [i for i in range(c["w0"], c["w1"] + 1) if i not in left and _n(words[i]["w"])]
        for k in range(len(here) - len(want) + 1):
            seq = here[k:k + len(want)]
            if [_n(words[i]["w"]) for i in seq] == want:
                if not any(_CTA.search(words[i]["w"]) for i in seq):
                    cut |= set(seq)
                break
    if sum(words[i]["e"] - words[i]["s"] for i in cut) > cfg.get("read_back_max_cut", 4.0):
        cut = set()
    return {"put_back": back, "cut": sorted(cut), "by": who,
            "asked": {"put_back": res.get("put_back", []), "cut": res.get("cut", [])}}


def plan_retakes(transcript: dict[str, Any], product: str, llm_cfg: dict[str, Any],
                 cfg: dict[str, Any], ask: Any = None) -> dict[str, Any]:
    """mode "script": the LLM reads the whole script and decides every cut, the
    rules below are only its hints. mode "rules" (default): rules decide, the LLM only
    proposes clause drops that need rule evidence. A script plan that cuts more than
    max_drop_share of the speech falls back to the rules."""
    if cfg.get("mode", "rules") != "script" or not cfg.get("enabled", True):
        return plan_rules(transcript, product, llm_cfg, cfg)
    from . import script_cut

    if ask is None:
        def ask(system: str, user: str, schema: dict[str, Any]) -> Any:
            return _chat(llm_cfg, system, user, schema)[0]
    words = all_words(transcript)
    rules = plan_rules(transcript, product, llm_cfg, {**cfg, "use_llm": False})
    cl = clauses(words, cfg.get("pause", 0.35), cfg.get("max_words", 14))
    if cfg.get("llm_style", "judge") == "judge":
        weak = [h for h in rules["hints"] if not h["strong"]]
        cands = script_cut.candidates(words, cl, rules, weak, _BLOOPER)
        sc = script_cut.judge(words, cands, product, llm_cfg, cfg, ask)
        sc["script"] = " ".join(w["w"] for i, w in enumerate(words)
                                if i not in set(sc["word_drops"]))
    else:
        sc = script_cut.plan_script(words, cl, product, llm_cfg, cfg,
                                    script_cut.hints_text(rules, words, cl), ask)
    total = sum(w["e"] - w["s"] for w in words) or 1.0
    share = sum(words[i]["e"] - words[i]["s"] for i in sc["word_drops"]) / total
    if not sc["runs"] or share > cfg.get("max_drop_share", 0.4):
        why = ("LLM unavailable" if not sc["runs"]
               else f"LLM wanted to cut {share:.0%} of the speech")
        return {**rules, "mode": "rules", "note": f"{why}; rule-based cuts used",
                "script_note": sc.get("note")}
    return {"mode": "script", "n_clauses": len(cl), "drops": [], "stutters": [],
            "restarts": [], "word_drops": sc["word_drops"], "runs": sc["runs"],
            "script": sc["script"], "note": sc.get("note"),
            "decisions": sc.get("decisions"), "rules": {
                k: rules.get(k) for k in ("drops", "stutters", "restarts", "reopenings")}}


def plan_rules(transcript: dict[str, Any], product: str, llm_cfg: dict[str, Any],
               cfg: dict[str, Any],
               llm_answer: list[dict[str, Any]] | None = None,
               llm_by: str | None = None,
               read_back: list[int] | None = None,
               read_back_all: dict[str, Any] | None = None) -> dict[str, Any]:
    """Clause drops: rule-based (stutters, restarts, ...) plus the LLM's. `llm_answer`: a
    saved answer to replay instead of asking; `llm_by`: who gave it (retakes.json "llm");
    `read_back`: the clauses a saved read-back put back (retakes.json "read_back");
    `read_back_all`: a saved read-back of the whole cut script (retakes.json)."""
    words = all_words(transcript)
    cl = clauses(words, cfg.get("pause", 0.35), cfg.get("max_words", 14))
    st = stutters(words) if cfg.get("stutters", True) else []
    hints = retake_hints(cl)
    result: dict[str, Any] = {"n_clauses": len(cl), "drops": [], "stutters": st,
                              "hints": hints, "note": None}
    if not cfg.get("enabled", True) or not words:
        result["drops"], result["stutters"] = [], []
        return result
    llm_drops: list[dict[str, Any]] = []
    if llm_answer is not None:
        llm_drops, result["llm"] = llm_answer, "replay"
    elif cfg.get("use_llm", True):
        schema = {"type": "object", "properties": {"drop": {"type": "array", "items": {
            "type": "object", "properties": {
                "id": {"type": "integer"},
                "kind": {"type": "string",
                         "enum": ["retake", "false_start", "blooper", "crew", "repeat"]},
                "reason": {"type": "string"}},
            "required": ["id", "kind", "reason"]}}}, "required": ["drop"]}
        lines = "\n".join(f"[{c['id']}] {c['start']:.1f}s: {c['text']}" for c in cl)
        hint_txt = ", ".join(f"{h['earlier']}->{h['later']}" for h in hints) or "-"
        try:
            res, result["llm"] = _chat({**llm_cfg, "think": cfg.get("think", True)}, SYSTEM,
                                       PROMPT.format(product=product, hints=hint_txt,
                                                     lines=lines), schema)
            llm_drops = res.get("drop", [])
        except LLMError as e:
            result["note"] = f"LLM unavailable, only rule-based cuts: {e}"[:200]
    byid = {c["id"]: c for c in cl}
    # Claude's cuts stand on their own: on hand-fixed jobs the user cut 111 of the 121 it
    # wanted that the evidence rule below held back, and judged all 58 they rated right
    # (2026-12-15). The local model (also Claude's fallback) still needs the evidence.
    by = llm_by if llm_answer is not None else result.get("llm")
    trusted = cfg.get("trust_claude", True) and str(by or "").startswith("claude")
    # A weak hint (only loosely similar wording) is not enough evidence on its own.
    min_ratio = cfg.get("hint_ratio", 0.6)
    hinted = {h["earlier"] for h in hints if h["strong"] or h["ratio"] >= min_ratio}
    seen = set()
    drops = []
    rejected = []
    evidenced = set()  # drops the local model's rule would have made too
    for d in llm_drops:
        c = byid.get(d.get("id"))
        if c is None or c["id"] in seen:
            continue
        seen.add(c["id"])
        # An 8B model over-cuts (it dropped CTAs in tests), so every drop needs evidence:
        # a retake hint, blooper words, a tiny clause, or a long pause before it. After a long
        # pause the talent starts over or says something off-script ("| 27 s | Gimana sih
        # catamu?"): of the drops held back on hand-fixed jobs, 7 of 11 the user cut by hand
        # came after 3 s or more, against 6 of 22 they left in.
        prev = byid.get(c["id"] - 1)
        standalone = prev is None or bool(_PUNCT.search(prev["text"]))
        tiny = len(c["text"].split()) <= cfg.get("tiny_clause", 2) and standalone
        paused = prev is not None and c["start"] - prev["end"] >= cfg.get("held_pause", 3.0)
        if c["id"] in hinted or _is_blooper(c["text"]) or tiny or paused:
            evidenced.add(c["id"])
        elif not trusted:
            rejected.append({"id": c["id"], "kind": d.get("kind"), "text": c["text"][:60],
                             **{k: c[k] for k in ("start", "end", "w0", "w1")},
                             "reason": str(d.get("reason", ""))[:80]})
            continue
        drops.append({**{k: c[k] for k in ("id", "start", "end", "text")},
                      "kind": d.get("kind"), "reason": str(d.get("reason", ""))[:80]})
    # Safety: never let the LLM delete more than max_drop_share of the speech.
    total = sum(c["end"] - c["start"] for c in cl) or 1.0
    cap = cfg.get("max_drop_share", 0.3)

    def share(ds: list[dict[str, Any]]) -> float:
        return sum(d["end"] - d["start"] for d in ds) / total

    put_back = read_back
    if share(drops) > cap and trusted and put_back is None and llm_answer is None:
        # the script that is left must still make sense heard and read (owner, 2026-12-15)
        try:
            put_back = read_back_script(cl, {d["id"] for d in drops}, product, llm_cfg, cfg)
        except LLMError as e:
            result["note"] = f"read-back unavailable: {e}"[:200]
    if share(drops) > cap and trusted and put_back is not None:
        wanted = share(drops)
        drops = [d for d in drops if d["id"] not in set(put_back)]
        result["read_back"] = {"put_back": sorted(put_back), "wanted": round(wanted, 3)}
        result["note"] = (f"LLM wanted to drop {wanted:.0%} of speech; read the script back "
                          f"and put back {len(put_back)} clause(s)")
    if share(drops) > (cap if "read_back" not in result
                       else cfg.get("max_drop_share_hard", 0.5)):
        wanted = share(drops)
        result.pop("read_back", None)
        drops = [d for d in drops if d["id"] in evidenced]
        if share(drops) <= cap and trusted:
            result["note"] = (f"LLM wanted to drop {wanted:.0%} of speech; kept only drops "
                              "with other evidence")
        else:
            result["note"] = (f"LLM wanted to drop {wanted:.0%} of speech; kept only drops "
                              "backed by a retake hint")
            drops = [d for d in drops if d["id"] in hinted]
    have = {d["id"] for d in drops}
    for h in hints:
        if h["strong"] and h["earlier"] not in have:
            c = byid[h["earlier"]]
            drops.append({**{k: c[k] for k in ("id", "start", "end", "text")},
                          "kind": "retake", "reason": f"rule: restarted in clause {h['later']}"})
        have.add(h["earlier"])
    reop = reopenings(cl, cfg.get("reopen_words", 4), cfg.get("reopen_window", 15.0),
                      cfg.get("reopen_next_words", 4), cfg.get("reopen_done_clauses", 2)) \
        if cfg.get("reopenings", True) else []
    done = {d["id"] for d in drops}  # `have` also holds weak hints that were not dropped
    word_drops: set[int] = set()

    def gap(ix: list[int]) -> float:
        return max((words[j + 1]["s"] - words[j]["e"] for j in ix[:-1]), default=0.0)

    for r in reop:
        a, b, m = byid[r["earlier"]], byid[r["later"]], r["words"]
        ai = list(range(a["w0"], a["w0"] + m))
        bi = list(range(b["w0"], b["w0"] + m))
        if (gap(bi) > cfg.get("hesitation", 0.5) and gap(ai) <= cfg.get("pause", 0.35)
                and r["later"] - r["earlier"] >= 1):
            # The retry stops inside the shared opening ("cara | ...pulls the glass closer...
            # | minumnya juga gampang"): keep the first take's fluent opening, cut the rest of
            # that take and the retry's copy of the opening. Still only deletions, in order.
            drops = [d for d in drops if d["id"] != a["id"]]
            done.discard(a["id"])
            word_drops |= set(range(a["w0"] + m, a["w1"] + 1)) | set(bi)
            for cid in range(r["earlier"] + 1, r["later"]):
                if cid not in done:
                    done.add(cid)
                    c = byid[cid]
                    drops.append({**{k: c[k] for k in ("id", "start", "end", "text")},
                                  "kind": "retake", "reason": f"rule: tried again in clause "
                                  f"{r['later']}, fluent opening kept from clause {a['id']}"})
                    have.add(cid)
            have.add(a["id"])
            r["kept_opening"] = True
            continue
        # a lead-in said after a long pause that runs straight into the retry ("... | 3 s |
        # dan kalau sudah nge-set kayak gini | enggak ada rasa lengket-lengket ...") is the
        # retry's own start, not part of the failed take
        last = r["later"]
        if r["later"] - r["earlier"] >= 2:
            c, p = byid[r["later"] - 1], byid[r["later"] - 2]
            opening = {_n(w["w"]) for w in words[b["w0"]:b["w0"] + m]}
            if (c["start"] - p["end"] >= cfg.get("lead_in_pause", 2.0)
                    and b["start"] - c["end"] <= cfg.get("lead_in_gap", 1.0)
                    and not _SENT_END.search(c["text"])
                    and not set(_content(c["text"])) & opening):
                last = c["id"]
        # a finished line said after a long pause between the two tries is its own line
        # ("Karena dia tuh sudah bisa meng... | 7 s | Kalau punya wajah kering, wajib cobain
        # yang ini. Karena dia tuh sudah bisa ..."): it stays when it shares nothing with them
        if last - r["earlier"] >= 2 and _SENT_END.search(byid[last - 1]["text"]):
            k = last - 1
            while k > r["earlier"] + 1 and byid[k]["start"] - byid[k - 1]["end"] < \
                    cfg.get("lead_in_pause", 2.0):
                k -= 1
            opening = {_n(w["w"]) for w in words[b["w0"]:b["w0"] + m]} - _STOP
            own = {t for cid in range(k, last) for t in _content(byid[cid]["text"])}
            n_words = sum(len(byid[cid]["text"].split()) for cid in range(k, last))
            if (byid[k]["start"] - byid[k - 1]["end"] >= cfg.get("lead_in_pause", 2.0)
                    and n_words >= 5 and not own & opening):
                last = k
        for cid in range(r["earlier"], last):
            if cid not in done:
                done.add(cid)
                c = byid[cid]
                drops.append({**{k: c[k] for k in ("id", "start", "end", "text")},
                              "kind": "retake",
                              "reason": f"rule: same opening tried again in clause {r['later']}"})
                have.add(cid)
    result["reopenings"] = reop
    gone = {d["id"] for d in drops}
    for k, c in enumerate(cl):
        if c["id"] in gone:
            continue
        nwords = len(c["text"].split())
        nxt = cl[k + 1] if k + 1 < len(cl) else None
        prv = cl[k - 1] if k > 0 else None
        gap_after = (nxt["start"] - c["end"]) if nxt else 99.0
        # a clause cut off only by max_words is the tail of a sentence, not a false start
        standalone = (prv is None or bool(_PUNCT.search(prv["text"]))
                      or c["start"] - prv["end"] > cfg.get("pause", 0.35))
        kind = None
        if nwords <= 6 and _is_blooper(c["text"]):
            kind, why = "blooper", "rule: blooper words"
        elif (c["id"] not in have and nwords <= 2 and standalone
              and gap_after >= cfg.get("dangling_gap", 2.0)
              and not _SENT_END.search(c["text"]) and not c["text"].rstrip().endswith(",")
              # "ke wajah | tuh |" ends the line before; "16 |" is a shade held up
              and not all(_n(x) in _TAILS or x.isdigit() for x in c["text"].split())
              and nxt is not None
              and _retried(c, cl[k + 1:k + 1 + cfg.get("dangling_look", 3)])):
            kind, why = "false_start", "rule: dangling words before a long pause"
        if kind:
            have.add(c["id"])
            drops.append({**{x: c[x] for x in ("id", "start", "end", "text")},
                          "kind": kind, "reason": why})
    out = {i for d in drops for i in range(byid[d["id"]]["w0"], byid[d["id"]]["w1"] + 1)}
    for d in drops:
        c = byid[d["id"]]
        if _SALAH.search(d["text"]) and len(d["text"].split()) <= 3:
            word_drops |= set(called_off(words, c["w0"], c["w1"])) - out
    tail = after_closing(words, cfg.get("end_gap", 2.5), cfg.get("end_words", 12))
    if tail:
        result["after_closing"] = " ".join(words[i]["w"] for i in tail)
    result["drops"] = sorted(drops, key=lambda d: d["start"])
    result["word_drops"] = sorted(word_drops | set(tail))
    result["rejected"] = rejected
    result["restarts"] = (restarts(words, mumble_p=cfg.get("mumble_p", 0.15),
                                   late_pause=cfg.get("restart_late_pause", 1.5),
                                   min_content=cfg.get("restart_min_content", 3))
                          if cfg.get("restarts", True) else [])
    rb = read_back_all
    if rb is None and llm_answer is None and trusted and cfg.get("read_back", True):
        # the whole cut script, rules' cuts too, must make sense heard and read (owner,
        # 2026-12-15): Claude reads it back
        try:
            rb = _read_back_whole(words, cl, result, product, llm_cfg, cfg)
        except LLMError as e:
            result["note"] = (result.get("note") or "") + f" read-back unavailable: {e}"[:200]
    if rb is not None:
        result["read_back_all"] = rb
    return result


def cut_intervals(plan: dict[str, Any], transcript: dict[str, Any]) -> list[tuple[float, float]]:
    """Source time ranges to remove. Edges sit halfway into the neighbouring gaps."""
    words = all_words(transcript)
    idx = cut_words(plan, words)
    rb = plan.get("read_back_all") or {}
    back = set(rb.get("put_back", []))
    idx = (idx - back) | set(rb.get("cut", []))
    out = []
    for i in sorted(idx):
        s = words[i]["s"]
        e = words[i]["e"]
        if i > 0 and i - 1 not in idx:
            s = max(words[i - 1]["e"], s - 0.08)
        if i + 1 < len(words):
            # inside a dropped run, bridge the gap; at its end, stop just before the next word
            e = words[i + 1]["s"] if i + 1 in idx else min(words[i + 1]["s"], e + 0.08)
        out.append((round(s, 3), round(e, 3)))
    for r in plan.get("restarts", []):
        if "until" in r and not back & set(range(r["i0"], r["i1"] + 1)):
            # mumbled restart: cut the pause up to the good take as well
            out.append((round(words[r["i1"]]["s"], 3), round(r["until"], 3)))
    return out


def cut_words(plan: dict[str, Any], words: list[dict[str, Any]]) -> set[int]:
    """Indexes of the words the plan cuts (before the read-back)."""
    idx: set[int] = set(plan.get("word_drops", []))
    for r in plan.get("restarts", []):
        idx |= set(range(r["i0"], r["i1"] + 1))
    for d in plan.get("drops", []):
        idx |= {i for i, w in enumerate(words) if w["s"] >= d["start"] - 1e-3
                and w["e"] <= d["end"] + 1e-3}
    # a repeat drops its earlier copy only when the later copy stays ("lain. | lain dan":
    # the second "lain" goes with its clause, so the first one must stay)
    idx |= {s["i"] for s in plan.get("stutters", []) if s["i"] + 1 not in idx}
    return idx
