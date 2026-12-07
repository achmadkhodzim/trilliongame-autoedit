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
}
export type PreviewState = { state: 'none' | 'making' | 'ready' | 'failed' | 'no_source'; error: string | null }
export interface CutParts {
  duration: number
  keep: Range[]
  out_offset: number
  words: CPWord[]
  parts: CutPart[]
  preview: PreviewState
  busy: boolean
}

/** A pending change: put back a part the AI cut, or cut words of the finished video. */
export type Pending = { kind: 'restore'; part: CutPart } | { kind: 'cut'; words: number[] }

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
