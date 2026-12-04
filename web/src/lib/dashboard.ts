// Pure numbers for the Dashboard, computed from /api/jobs and /api/inputs.
// Type-only imports, so a plain Node script can check these functions.
import type { InputVideo, Job } from './api'

const DAY = 86400

/** Raw takes in input/ with no job yet (newest first), and those not among the `seen` names. */
export function newTakes(inputs: InputVideo[], seen: ReadonlySet<string> | null): { unedited: InputVideo[]; fresh: InputVideo[] } {
  const unedited = inputs.filter((v) => v.jobs === 0).sort((a, b) => b.modified - a.modified)
  const fresh = seen == null ? [] : unedited.filter((v) => !seen.has(v.name))
  return { unedited, fresh }
}

export interface WeekStats {
  done: number
  rawSec: number
  finalSec: number
  cutPct: number | null
  avgEditSec: number | null
}

/** Done edits that finished in the last 7 days. Jobs without numbers are left out of the
 *  sums and averages, never counted as zero. */
export function weekStats(jobs: Job[], now: number): WeekStats {
  const week = jobs.filter((j) => j.status === 'done' && (j.finished ?? j.updated) >= now - 7 * DAY)
  let rawSec = 0
  let finalSec = 0
  for (const j of week) {
    const a = j.stats?.duration_in
    const b = j.stats?.duration_out
    if (a && b) {
      rawSec += a
      finalSec += b
    }
  }
  const timed = week.filter((j) => j.started && j.finished && j.finished > j.started)
  const avgEditSec = timed.length ? timed.reduce((s, j) => s + (j.finished! - j.started!), 0) / timed.length : null
  return {
    done: week.length,
    rawSec,
    finalSec,
    cutPct: rawSec > 0 ? Math.max(0, Math.round((1 - finalSec / rawSec) * 100)) : null, // hook + end card can outgrow the cuts
    avgEditSec,
  }
}

const dayKey = (t: number) => {
  const d = new Date(t * 1000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export interface DayCount {
  day: string
  label: string
  done: number
  failed: number
}

/** Exactly `days` local-date buckets, oldest first, counting finished and failed edits. */
export function perDay(jobs: Job[], now: number, days = 14): DayCount[] {
  const out: DayCount[] = []
  const today = new Date(now * 1000)
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
    out.push({
      day: dayKey(d.getTime() / 1000),
      label: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
      done: 0,
      failed: 0,
    })
  }
  const byDay = new Map(out.map((b) => [b.day, b]))
  for (const j of jobs) {
    if (j.status !== 'done' && j.status !== 'failed') continue
    const b = byDay.get(dayKey(j.finished ?? j.updated))
    if (b) b[j.status] += 1
  }
  return out
}

/** Done edits per product, most first. */
export function perProduct(jobs: Job[]): { id: string | null; name: string; n: number }[] {
  const m = new Map<string, { id: string | null; name: string; n: number }>()
  for (const j of jobs) {
    if (j.status !== 'done') continue
    const k = j.product_id || `name:${j.product_name || ''}`
    const row = m.get(k) || { id: j.product_id || null, name: j.product_name || 'Unknown product', n: 0 }
    row.n += 1
    m.set(k, row)
  }
  return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
}
