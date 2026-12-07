/** The Jobs page's "Select" mode: which picked edits a bulk redo queues, and which it skips and why. */

type Redoable = { id: string; status: string; has_video?: boolean }

/** Why a picked edit is not redone: it is already running or queued, its take file was deleted
 *  (a redo needs the take again), or it still waits for its product link (no redo there yet). */
export type SkipReason = 'busy' | 'noTake' | 'needsProduct'

/** Where a bulk redo starts, the same choices as one edit's menu: re-render keeps the transcript
 *  and the cut's inputs (from the EDL on); "everything" starts again from the transcript. */
export const REDO_FROM = { rerender: 'edl', everything: 'transcribe' } as const
export type RedoFrom = keyof typeof REDO_FROM

export function skipReason(j: Redoable): SkipReason | null {
  if (j.status === 'running' || j.status === 'queued') return 'busy'
  if (j.status === 'needs_product') return 'needsProduct'
  if (j.has_video === false) return 'noTake'
  return null
}

/** The picked edits among `jobs` (in the list's order), split into those to queue and those skipped. */
export function redoPlan<T extends Redoable>(jobs: T[], picked: ReadonlySet<string>): { todo: T[]; skipped: { job: T; why: SkipReason }[] } {
  const todo: T[] = []
  const skipped: { job: T; why: SkipReason }[] = []
  for (const j of jobs) {
    if (!picked.has(j.id)) continue
    const why = skipReason(j)
    if (why) skipped.push({ job: j, why })
    else todo.push(j)
  }
  return { todo, skipped }
}

/** Picks `ids` (on) or drops them (off), as a new set. */
export function pickIds(cur: ReadonlySet<string>, ids: string[], on: boolean): Set<string> {
  const n = new Set(cur)
  for (const id of ids) {
    if (on) n.add(id)
    else n.delete(id)
  }
  return n
}
