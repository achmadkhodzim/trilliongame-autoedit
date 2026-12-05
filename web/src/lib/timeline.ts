// Pure timeline model for the hand-edit editor. All times are source seconds.
export type Range = [number, number]

export interface TLWord {
  i: number
  w: string
  s: number
  e: number
  kept: boolean
  edited?: 'new' | 'saved' // caption text fixed on the timeline: not saved yet / saved
}
export interface Edit {
  id: string
  kind: 'cut' | 'restore' | 'hook_off' | 'caption'
  src: Range | null
  text: string
  new_text?: string | null // caption edits: the word as the captions now show it
  label: string
}
export interface TimelineData {
  duration: number
  fps: number
  has_audio: boolean
  source_missing: boolean
  hop: number
  levels: number[]
  words: TLWord[]
  keep: Range[]
  hook: { src: Range; text: string } | null
  out_offset: number // finished-video time where the take starts (hook + its flash)
  hook_off: boolean
  edits: Edit[]
  preview: { state: 'none' | 'making' | 'ready' | 'failed' | 'no_source'; error: string | null }
  busy: boolean
}

export const PAD = 0.08
export const MIN_SLIVER = 0.02

const r3 = (x: number) => Math.round(x * 1000) / 1000

/** Clamp to [0, duration], round to 3 decimals, sort, merge touching, drop slivers. */
export function normalize(r: Range[], duration: number): Range[] {
  const rs = r
    .map(([s, e]): Range => [r3(Math.min(Math.max(s, 0), duration)), r3(Math.min(Math.max(e, 0), duration))])
    .filter(([s, e]) => e - s >= MIN_SLIVER - 1e-9)
    .sort((a, b) => a[0] - b[0])
  const out: Range[] = []
  for (const [s, e] of rs) {
    const last = out[out.length - 1]
    if (last && s <= last[1]) last[1] = Math.max(last[1], e)
    else out.push([s, e])
  }
  return out
}

const BIG = 1e9

export function union(a: Range[], b: Range[]): Range[] {
  return normalize([...a, ...b], BIG)
}

export function subtract(a: Range[], b: Range[]): Range[] {
  const cuts = normalize(b, BIG)
  const out: Range[] = []
  for (const [s0, e] of normalize(a, BIG)) {
    let s = s0
    for (const [cs, ce] of cuts) {
      if (ce <= s || cs >= e) continue
      if (cs > s) out.push([s, cs])
      s = Math.max(s, ce)
    }
    if (s < e) out.push([s, e])
  }
  return out
}

export function sameKeep(a: Range[], b: Range[]): boolean {
  const x = normalize(a, BIG)
  const y = normalize(b, BIG)
  return x.length === y.length && x.every((r, k) => Math.abs(r[0] - y[k][0]) <= MIN_SLIVER && Math.abs(r[1] - y[k][1]) <= MIN_SLIVER)
}

export function toOut(keep: Range[], t: number): number | null {
  let acc = 0
  for (const [s, e] of keep) {
    if (t >= s && t <= e) return r3(acc + (t - s))
    acc += e - s
  }
  return null
}

export function outDuration(keep: Range[]): number {
  return r3(keep.reduce((n, [s, e]) => n + (e - s), 0))
}

export function cutWords(keep: Range[], words: TLWord[], i0: number, i1: number, duration: number): Range[] {
  const first = words[i0]
  const last = words[i1]
  const prev = words[i0 - 1]
  const next = words[i1 + 1]
  const s = prev ? Math.min(prev.e + PAD, first.s) : first.s - PAD
  const e = next ? Math.max(next.s - PAD, last.e) : duration
  return normalize(subtract(keep, [[s, e]]), duration)
}

const SHORT_PAUSE = 0.5 // a pause this short between two words comes back with the word
const GAP_FILL = 0.15 // a cut gap this short next to what came back is closed too
const EPS_T = 1e-6

/** Put words back: the words, the short pauses around them (as a cut takes them), and no
 * leftover sliver of cut between them and a kept neighbour. Put back right after Cut gives
 * the same kept list back. */
export function restoreWords(keep: Range[], words: TLWord[], i0: number, i1: number, duration: number): Range[] {
  const first = words[i0]
  const last = words[i1]
  const prev = words[i0 - 1]
  const next = words[i1 + 1]
  let s = first.s - PAD
  let e = last.e + PAD
  if (prev && first.s - prev.e < SHORT_PAUSE) s = Math.min(s, prev.e + PAD)
  if (next && next.s - last.e < SHORT_PAUSE) e = Math.max(e, next.s - PAD)
  const out = normalize(union(keep, [[s, e]]), duration)
  const merged: Range[] = []
  for (const r of out) {
    const p = merged[merged.length - 1]
    const touches = p && ((p[1] >= s - EPS_T && p[1] <= e + EPS_T) || (r[0] >= s - EPS_T && r[0] <= e + EPS_T))
    if (p && touches && r[0] - p[1] < GAP_FILL) p[1] = r[1]
    else merged.push([r[0], r[1]])
  }
  return merged
}

export function dragEdge(keep: Range[], piece: number, side: 'start' | 'end', t: number, duration: number): Range[] {
  const rs = normalize(keep, duration).map((r): Range => [r[0], r[1]])
  const r = rs[piece]
  if (!r) return rs
  if (side === 'start') r[0] = Math.min(t, r[1] - MIN_SLIVER)
  else r[1] = Math.max(t, r[0] + MIN_SLIVER)
  return normalize(rs, duration)
}

/** Times (seconds) where the level (dB, one value per hop) crosses `db`. */
export function pauseEdges(levels: number[], hop: number, db = -35): number[] {
  const out: number[] = []
  for (let k = 1; k < levels.length; k++) {
    if ((levels[k - 1] < db) !== (levels[k] < db)) out.push(r3(k * hop))
  }
  return out
}

export function snap(t: number, targets: number[], tol: number): number {
  let best = t
  let bd = tol
  for (const x of targets) {
    const d = Math.abs(x - t)
    if (d <= bd) { best = x; bd = d }
  }
  return best
}

export function toFrame(t: number, fps: number): number {
  return Math.round(t * fps) / fps
}

/** Playback tolerance (s): a seek to a keep start may report a frame time just below it. */
export const PLAY_EPS = 0.002

export function playStep(keep: Range[], t: number, inCutMode: boolean, duration: number): { seek?: number; stop?: boolean; inCutMode: boolean } {
  if (keep.some(([s, e]) => t >= s - PLAY_EPS && t <= e)) return { inCutMode: false }
  const next = keep.find(([s]) => s - PLAY_EPS > t)
  if (inCutMode) return t >= duration ? { stop: true, inCutMode: false } : { inCutMode: true }
  if (!next) return { stop: true, inCutMode: false }
  return { seek: next[0], inCutMode: false }
}

export class History<T = Range[]> {
  private stack: T[]
  private at = 0

  constructor(initial: T) {
    this.stack = [initial]
  }

  push(k: T): void {
    this.stack = this.stack.slice(0, this.at + 1)
    this.stack.push(k)
    this.at = this.stack.length - 1
  }

  undo(): T | null {
    if (!this.canUndo()) return null
    this.at -= 1
    return this.stack[this.at]
  }

  redo(): T | null {
    if (!this.canRedo()) return null
    this.at += 1
    return this.stack[this.at]
  }

  current(): T {
    return this.stack[this.at]
  }

  canUndo(): boolean {
    return this.at > 0
  }

  canRedo(): boolean {
    return this.at < this.stack.length - 1
  }
}

// ---- caption words ----

const PUNCT = /[.,!?;:]+$/
const normWord = (t: string) => t.toLowerCase().replace(/[.,!?;:"“”'()]/g, '')

/** Positions of the other kept words that read the same as word `k` (for "Fix all"). */
export function sameWordAt(words: TLWord[], k: number): number[] {
  const key = normWord(words[k].w)
  if (key.length < 3) return []
  return words.flatMap((w, j) => (j !== k && w.kept && normWord(w.w) === key ? [j] : []))
}

/** `t` with the sentence punctuation of `orig` ("Melisil." + "Melasyl," -> "Melasyl."). */
export function keepTail(orig: string, t: string): string {
  const tail = orig.match(PUNCT)?.[0] ?? ''
  return t.replace(PUNCT, '') + tail
}

// ---- a range of the take marked on the clip track ----

/** Seconds of `r` that are kept and that are cut. */
export function rangeParts(keep: Range[], r: Range): { kept: number; cut: number } {
  const kept = keep.reduce((n, [s, e]) => n + Math.max(0, Math.min(e, r[1]) - Math.max(s, r[0])), 0)
  return { kept: r3(kept), cut: r3(r[1] - r[0] - kept) }
}

export function cutRange(keep: Range[], r: Range, duration: number): Range[] {
  return normalize(subtract(keep, [r]), duration)
}

export function restoreRange(keep: Range[], r: Range, duration: number): Range[] {
  return normalize(union(keep, [r]), duration)
}

export type PlayheadAction = { kind: 'cut' | 'add'; range: Range | null }

/** What "left / right of the playhead" does at take time `t`. Each side looks at the footage
 *  just next to the playhead on that side: kept, it cuts that kept part up to the playhead; cut,
 *  it puts back the cut stretch up to the clip on that side (or the take's start / end). So on a
 *  clip edge one side can cut and the other add. `range` is null when nothing would change. */
export function playheadAction(keep: Range[], t: number, side: 'left' | 'right', duration: number): PlayheadAction {
  // a frame time can sit a hair off a (rounded) clip edge: look PLAY_EPS beyond the playhead
  const probe = side === 'left' ? t - PLAY_EPS : t + PLAY_EPS
  const p = keep.find(([s, e]) => s <= probe && probe < e)
  let r: Range
  if (p) r = side === 'left' ? [p[0], Math.min(t, p[1])] : [Math.max(t, p[0]), p[1]]
  else if (side === 'left') r = [keep.reduce((m, [, e]) => (e <= t ? Math.max(m, e) : m), 0), t]
  else r = [t, keep.reduce((m, [s]) => (s >= t ? Math.min(m, s) : m), duration)]
  const range: Range | null = r[1] - r[0] >= MIN_SLIVER ? [r3(r[0]), r3(r[1])] : null
  return { kind: p ? 'cut' : 'add', range }
}

/** Split at the playhead: the first split leaves a mark at `t`; the next one, somewhere else,
 * marks the part between the two (in either order) and drops the mark. A split on the mark
 * itself changes nothing. */
export function splitAt(mark: number | null, t: number): { mark: number | null; range: Range | null } {
  if (mark == null) return { mark: r3(t), range: null }
  if (Math.abs(t - mark) < MIN_SLIVER) return { mark, range: null }
  return { mark: null, range: [r3(Math.min(mark, t)), r3(Math.max(mark, t))] }
}
