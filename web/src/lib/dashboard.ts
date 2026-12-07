// Pure numbers for the Dashboard, computed from /api/jobs and /api/inputs.
// Type-only imports from api.ts, so a plain Node script can check these functions.
import type { InputVideo, Job } from './api'
import { dayKey, daysIn, inRange, type Range } from './dateRange.ts'

/** The to-edit queue: raw takes in input/ with no job yet and not skipped, newest arrival first;
 *  and those of them not among the `seen` names. */
export function newTakes(inputs: InputVideo[], seen: ReadonlySet<string> | null): { unedited: InputVideo[]; fresh: InputVideo[] } {
  const unedited = inputs.filter((v) => v.jobs === 0 && !v.skipped).sort((a, b) => b.arrived - a.arrived || b.modified - a.modified)
  const fresh = seen == null ? [] : unedited.filter((v) => !seen.has(v.name))
  return { unedited, fresh }
}

export interface PeriodStats {
  done: number
  rawSec: number
  finalSec: number
  cutPct: number | null
  avgEditSec: number | null
}

const finishedAt = (j: Job) => j.finished ?? j.updated

/** Done edits that finished in the range. Jobs without numbers are left out of the
 *  sums and averages, never counted as zero. */
export function periodStats(jobs: Job[], r: Range): PeriodStats {
  const done = jobs.filter((j) => j.status === 'done' && inRange(finishedAt(j), r))
  let rawSec = 0
  let finalSec = 0
  for (const j of done) {
    const a = j.stats?.duration_in
    const b = j.stats?.duration_out
    if (a && b) {
      rawSec += a
      finalSec += b
    }
  }
  const timed = done.filter((j) => j.started && j.finished && j.finished > j.started)
  const avgEditSec = timed.length ? timed.reduce((s, j) => s + (j.finished! - j.started!), 0) / timed.length : null
  return {
    done: done.length,
    rawSec,
    finalSec,
    cutPct: rawSec > 0 ? Math.max(0, Math.round((1 - finalSec / rawSec) * 100)) : null, // hook + end card can outgrow the cuts
    avgEditSec,
  }
}

export interface DayCount {
  day: string
  label: string
  done: number
  failed: number
}

/** One bucket per local day of the range, oldest first, counting finished and failed edits. */
export function perDay(jobs: Job[], r: Range): DayCount[] {
  const out: DayCount[] = daysIn(r).map((d) => ({ day: d.key, label: d.label, done: 0, failed: 0 }))
  const byDay = new Map(out.map((b) => [b.day, b]))
  for (const j of jobs) {
    if (j.status !== 'done' && j.status !== 'failed') continue
    const b = byDay.get(dayKey(new Date(finishedAt(j) * 1000)))
    if (b) b[j.status] += 1
  }
  return out
}

/** Done edits per product that finished in the range, most first. `unknown` names the jobs
 *  without a product (pass the UI language's word). */
export function perProduct(jobs: Job[], r: Range, unknown = 'Unknown product'): { id: string | null; name: string; n: number }[] {
  const m = new Map<string, { id: string | null; name: string; n: number }>()
  for (const j of jobs) {
    if (j.status !== 'done' || !inRange(finishedAt(j), r)) continue
    const k = j.product_id || `name:${j.product_name || ''}`
    const row = m.get(k) || { id: j.product_id || null, name: j.product_name || unknown, n: 0 }
    row.n += 1
    m.set(k, row)
  }
  return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
}
