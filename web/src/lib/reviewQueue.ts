import type { Job } from './api.ts'
import { JOB_FILTERS, jobMatches, type JobFilter } from './jobFilters.ts'

/** The Edit list as last shown in this browser tab: which tab was picked and the jobs in on-screen order. */
export type ListOrder = { filter: JobFilter; ids: string[] }

type QueueJob = { id: string; created: number; status: string; ready?: number | null; has_output?: boolean }

/** Prev / next for the edit page, and how many others there are.
 *  With `list` it walks the Edit list's tab in the order it was shown; a video that has since left that tab
 *  (say, marked ready while walking "Belum dicek") drops out but still knows its place. Without `list` it walks
 *  the edits waiting for review, oldest first. Past the end, next wraps to the start. */
export function reviewNeighbours<T extends QueueJob>(
  all: T[],
  current: { id: string; created: number },
  list?: ListOrder,
): { prev: T | undefined; next: T | undefined; left: number } {
  let queue: T[]
  let cmp: (a: { id: string; created: number }, b: { id: string; created: number }) => number
  if (list) {
    const rank = new Map(list.ids.map((id, i) => [id, i]))
    const byId = new Map(all.map((j) => [j.id, j]))
    queue = list.ids.map((id) => byId.get(id)).filter((j): j is T => !!j && jobMatches(j as unknown as Job, list.filter))
    // a current video the list never showed sorts first, so next starts at the top
    cmp = (a, b) => (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1)
  } else {
    queue = all.filter((j) => j.status === 'done' && !j.ready && j.has_output !== false).sort((a, b) => a.created - b.created)
    cmp = (a, b) => a.created - b.created
  }
  const others = queue.filter((j) => j.id !== current.id)
  const next = others.find((j) => cmp(j, current) > 0) || others[0]
  const before = others.filter((j) => cmp(j, current) < 0)
  return { prev: before[before.length - 1], next, left: others.length }
}

const ORDER_KEY = 'jobs-order'

/** Remember the Edit list's tab and on-screen order for prev/next on the edit page (this browser tab only). */
export function saveListOrder(list: ListOrder) {
  try {
    sessionStorage.setItem(ORDER_KEY, JSON.stringify(list))
  } catch {
    // storage full or blocked: prev/next falls back to the review queue
  }
}

export function readListOrder(): ListOrder | undefined {
  try {
    const v = JSON.parse(sessionStorage.getItem(ORDER_KEY) || 'null') as { filter?: unknown; ids?: unknown } | null
    if (!v || !(JOB_FILTERS as readonly unknown[]).includes(v.filter) || !Array.isArray(v.ids)) return undefined
    return { filter: v.filter as JobFilter, ids: v.ids.filter((x): x is string => typeof x === 'string') }
  } catch {
    return undefined
  }
}
