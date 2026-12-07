// The Edit review tab's paragraph: the whole take as one text, AI cuts struck through inline.
import type { CPWord, CutPart, CutParts, Pending, UnsurePart, Verdict } from './cutParts.ts'
import type { Range } from './timeline.ts'

export type Tok =
  /** a cut part: consecutive cut words with one source (AI, rule, trim or a person) */
  | { t: 'part'; part: CutPart; words: CPWord[] }
  /** cut words outside every part (fillers): shown faint, not tappable */
  | { t: 'filler'; words: CPWord[] }
  /** a word in the video; `unsure` = the AI-unsure clause it belongs to */
  | { t: 'word'; w: CPWord; unsure: string | null }
  /** a removed pause of `sec` seconds */
  | { t: 'pause'; sec: number }

function keptIn(keep: Range[], a: number, b: number): number {
  let n = 0
  for (const [s, e] of keep) n += Math.max(0, Math.min(e, b) - Math.max(s, a))
  return n
}

/** The paragraph's pieces in take order. A pause chip goes where the cut between two words
 * removed at least `minPause` seconds. */
export function paragraph(d: Pick<CutParts, 'words' | 'parts' | 'unsure' | 'keep'>, minPause = 3): Tok[] {
  const partOf = new Map<number, CutPart>()
  for (const p of d.parts) for (const i of p.words) partOf.set(i, p)
  const unsureOf = new Map<number, string>()
  for (const u of d.unsure ?? []) for (const i of u.words) unsureOf.set(i, u.id)
  const out: Tok[] = []
  let prev: CPWord | null = null
  for (const w of d.words) {
    if (prev) {
      const gap = w.s - prev.e
      const removed = gap - keptIn(d.keep, prev.e, w.s)
      if (removed >= minPause) out.push({ t: 'pause', sec: Math.round(removed * 10) / 10 })
    }
    prev = w
    const p = partOf.get(w.i)
    const last = out[out.length - 1]
    if (p) {
      if (last?.t === 'part' && last.part.id === p.id) last.words.push(w)
      else out.push({ t: 'part', part: p, words: [w] })
    } else if (!w.kept) {
      if (last?.t === 'filler') last.words.push(w)
      else out.push({ t: 'filler', words: [w] })
    } else out.push({ t: 'word', w, unsure: unsureOf.get(w.i) ?? null })
  }
  return out
}

export type PartLook = 'unjudged' | 'right' | 'back' | 'mine'

/** How a cut part looks: amber not judged, grey judged right, green put back, red a person's. */
export function partLook(p: CutPart, verdict: Verdict | null, restored: boolean): PartLook {
  if (restored) return 'back'
  if (p.by === 'human') return 'mine'
  return verdict === 'right' ? 'right' : 'unjudged'
}

/** Kept word indexes from a to b (either order), for "cut this". */
export function keptBetween(words: CPWord[], a: number, b: number): number[] {
  const [lo, hi] = a <= b ? [a, b] : [b, a]
  return words.filter((w) => w.kept && w.i >= lo && w.i <= hi).map((w) => w.i)
}

/** The next AI cut with no verdict after `from` (by time), wrapping round; null when none. */
export function nextUnjudged(parts: CutPart[], verdictOf: (p: CutPart) => Verdict | null, from: string | null): CutPart | null {
  const ai = parts.filter((p) => p.by !== 'human').sort((a, b) => a.s - b.s)
  const k = ai.findIndex((p) => p.id === from)
  const order = k < 0 ? ai : [...ai.slice(k + 1), ...ai.slice(0, k)]
  return order.find((p) => !verdictOf(p)) ?? null
}

/** Header numbers: AI cuts, how many are not judged, words the reviewer cut (saved or not). */
export function counts(parts: CutPart[], unsure: UnsurePart[], verdictOf: (x: { id: string; verdict: Verdict | null }) => Verdict | null,
  pending: Pending[], restored: Set<string>): { ai: number; open: number; mine: number } {
  const ai = parts.filter((p) => p.by !== 'human')
  const mine = parts.filter((p) => p.by === 'human' && !restored.has(p.id)).reduce((n, p) => n + p.words.length, 0)
    + pending.reduce((n, x) => n + (x.kind === 'cut' ? x.words.length : 0), 0)
  return { ai: ai.length, open: [...ai, ...unsure].filter((x) => !verdictOf(x)).length, mine }
}

/** A time in the take, to a tenth, with the reader's decimal mark: 52.4 -> "0:52,4". */
export function takeClock(s: number, lang: 'en' | 'id'): string {
  const t = `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`
  return lang === 'id' ? t.replace('.', ',') : t
}

/** The kept word being said at `t` seconds of the finished video: the last one that has
 * started (null before the first). */
export function wordAt(words: CPWord[], t: number): number | null {
  let best: number | null = null
  for (const w of words) {
    if (w.out == null) continue
    if (w.out <= t + 0.02) best = w.i
    else break
  }
  return best
}

/** The word, cut or kept, said at `t` seconds of the take: the last one started, so a gap
 * between words keeps the previous one (null before the first). */
export function wordAtTake(words: CPWord[], t: number): number | null {
  let best: number | null = null
  for (const w of words) {
    if (w.s <= t + 0.02) best = w.i
    else break
  }
  return best
}

/** Cut parts lying between kept words `a` and `b`: what the video just jumped over. */
export function jumped(parts: CutPart[], a: number | null, b: number | null): string[] {
  if (a == null || b == null || b - a < 2) return []
  return parts.filter((p) => p.words.some((i) => i > a && i < b)).map((p) => p.id)
}
