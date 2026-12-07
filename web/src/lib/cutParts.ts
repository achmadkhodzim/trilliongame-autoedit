// Quick cut fixes on the job page: what the AI cut, and the reviewer's put-backs and cuts.
// All times are source (take) seconds, except `out`, the word's start in the finished video.
import { cutWords, restoreWords, type Range } from './timeline.ts'

export interface CPWord {
  i: number
  w: string
  s: number
  e: number
  kept: boolean
  out: number | null
}
export interface CutPart {
  id: string
  s: number
  e: number
  text: string
  words: number[]
  kind: string
  sub: string
  reason: string
  /** who made the cut: an LLM choice, a rule, or a person (hand / Redo note) */
  by: 'ai' | 'rule' | 'human'
  /** which rule, when `by` is rule and the rule says ('' otherwise) */
  rule: string
  verdict: Verdict | null
}
export type Verdict = 'right' | 'wrong'
/** A clause the AI wanted to cut but the rules kept: still in the video. */
export interface UnsurePart {
  id: string
  s: number
  e: number
  text: string
  /** its kept words, the ones a "cut it" removes */
  words: number[]
  kind: string
  reason: string
  verdict: Verdict | null
}
export interface VerdictItem {
  src: [number, number]
  text: string
  kind: string
  by: string
  origin: 'cut' | 'unsure'
  verdict: Verdict
}
export type PreviewState = { state: 'none' | 'making' | 'ready' | 'failed' | 'no_source'; error: string | null }
export interface CutParts {
  duration: number
  keep: Range[]
  out_offset: number
  words: CPWord[]
  parts: CutPart[]
  unsure: UnsurePart[]
  preview: PreviewState
  busy: boolean
}

/** A pending change: put back a part the AI cut, or cut words of the finished video. */
export type Pending = { kind: 'restore'; part: CutPart } | { kind: 'cut'; words: number[]; unsure?: string }

/** Runs of consecutive word indexes: [3, 4, 7] -> [[3, 4], [7, 7]]. */
export function runs(idx: number[]): [number, number][] {
  const out: [number, number][] = []
  for (const i of [...new Set(idx)].sort((a, b) => a - b)) {
    const last = out[out.length - 1]
    if (last && i === last[1] + 1) last[1] = i
    else out.push([i, i])
  }
  return out
}

/** The kept ranges after the pending changes, in the order they were made (the newest wins,
 * as on the timeline). Cuts take the pause to the neighbours, put-backs their short pauses. */
export function applyPending(keep: Range[], words: CPWord[], pending: Pending[], duration: number): Range[] {
  let k = keep
  for (const p of pending) {
    const idx = p.kind === 'restore' ? p.part.words : p.words
    for (const [a, b] of runs(idx)) {
      if (!words[a] || !words[b]) continue
      k = p.kind === 'restore' ? restoreWords(k, words, a, b, duration) : cutWords(k, words, a, b, duration)
    }
  }
  return k
}

/** Kept words said within `span` s of the finished video's time `t`. */
export function wordsNear(words: CPWord[], t: number, span = 3): CPWord[] {
  return words.filter((w) => w.kept && w.out != null && Math.abs(w.out - t) <= span)
}

/** Seconds of the take to play for a part: 2 s of context on each side. */
export function clipRange(p: Pick<CutPart, 's' | 'e'>, duration: number, ctx = 2): Range {
  return [Math.max(0, p.s - ctx), Math.min(duration, p.e + ctx)]
}

/** Up to `n` words on each side of the words `idx`, for the sentence around a cut. */
export function context(words: CPWord[], idx: number[], n = 5): { before: CPWord[]; after: CPWord[] } {
  if (!idx.length) return { before: [], after: [] }
  const lo = Math.min(...idx)
  const hi = Math.max(...idx)
  return { before: words.slice(Math.max(0, lo - n), lo), after: words.slice(hi + 1, hi + 1 + n) }
}

/** Where the words `idx` sit in the finished video: their own start when kept, else the
 * start of the next kept word (the place the cut joins), else the end of the last one. */
export function outAt(words: CPWord[], idx: number[]): number | null {
  if (!idx.length) return null
  const lo = Math.min(...idx)
  const hi = Math.max(...idx)
  const own = words.slice(lo, hi + 1).find((w) => w.out != null)
  if (own) return own.out
  const next = words.slice(hi + 1).find((w) => w.out != null)
  if (next) return next.out
  const prev = words.slice(0, lo).reverse().find((w) => w.out != null)
  return prev && prev.out != null ? prev.out + (prev.e - prev.s) : null
}

/** The verdicts given in this visit, ready for POST /verdicts. */
export function verdictItems(parts: CutPart[], unsure: UnsurePart[], judged: Map<string, Verdict>): VerdictItem[] {
  const out: VerdictItem[] = []
  for (const p of parts) {
    const v = judged.get(p.id)
    if (v) out.push({ src: [p.s, p.e], text: p.text, kind: p.kind, by: p.by, origin: 'cut', verdict: v })
  }
  for (const u of unsure) {
    const v = judged.get(u.id)
    if (v) out.push({ src: [u.s, u.e], text: u.text, kind: u.kind, by: 'ai', origin: 'unsure', verdict: v })
  }
  return out
}

/** Neighbouring cut parts that meet at the same place in the finished video (one stretch
 * of the take the video jumps over), the AI's and rules' parts first, people's last. */
export interface PartGroup {
  key: string
  at: number | null
  s: number
  e: number
  parts: CutPart[]
}
export function groupParts(words: CPWord[], parts: CutPart[]): PartGroup[] {
  const out: PartGroup[] = []
  for (const p of [...parts].sort((a, b) => a.s - b.s)) {
    const at = outAt(words, p.words)
    const last = out[out.length - 1]
    if (last && at != null && last.at != null && Math.abs(last.at - at) < 0.05) {
      last.parts.push(p)
      last.e = Math.max(last.e, p.e)
    } else out.push({ key: p.id, at, s: p.s, e: p.e, parts: [p] })
  }
  for (const g of out) g.parts.sort((a, b) => Number(a.by === 'human') - Number(b.by === 'human') || a.s - b.s)
  return out
}
