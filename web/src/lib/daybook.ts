/** The daybook: one day (or range) of the pipeline, its stages, and how to step between days. */
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { accountParam } from './activeAccount.ts'
import { api } from './api.ts'
import { dayKey, rangeFor, type Range, type RangeChoice } from './dateRange.ts'

export interface Stages {
  new_takes: number
  editing: number
  to_review: number
  failed: number
  ready: number
  shopee_only: number
  tiktok_only: number
  both: number
}

export interface DayTotals {
  edited: number
  marked_ready: number
  shopee: number
  tiktok: number
}

export interface DayRow {
  day: string // YYYY-MM-DD
  edited: number
  shopee: number
  tiktok: number
}

export interface DayVideo {
  id: string
  video_id: string | null
  n_thumbs: number
  chosen_thumb: number | null
  updated: number
  upload_state: 'ready' | 'shopee' | 'tiktok' | 'both'
}

export interface ProductDay {
  product_id: string | null
  product_name: string | null
  edited: number
  shopee: number
  tiktok: number
  to_post_now: number
  to_post_then: number | null
  videos: DayVideo[]
}

export interface Daybook {
  now: Stages
  then: Stages | null
  totals: DayTotals
  days: DayRow[]
  products: ProductDay[]
}

/** The server takes at most 93 days; a longer range asks for its last 93 days. */
export const MAX_DAYBOOK_DAYS = 93

export function clampRange(r: Range): Range {
  const first = r.to - MAX_DAYBOOK_DAYS * 86400
  return r.from < first ? { from: first, to: r.to } : r
}

/** The daybook of a range for an account choice ('all', 'none' or an account id); refreshes every 30 s. */
export function useDaybook(range: Range, account: string) {
  const q = new URLSearchParams({ from: String(range.from), to: String(range.to) })
  const param = accountParam(account)
  q.set('account', param ?? 'all')
  return useQuery({
    queryKey: ['daybook', range.from, range.to, account],
    queryFn: () => api.get<Daybook>(`/api/daybook?${q}`),
    refetchInterval: 30000,
    placeholderData: keepPreviousData, // the strip and tiles stay while the next day loads
  })
}

const midnight = (y: number, m: number, d: number) => new Date(y, m, d)

/** The choice for one local day: today, yesterday, else a custom single day. */
function choiceForDay(d: Date, now: number): RangeChoice {
  const today = new Date(now * 1000)
  const t = midnight(today.getFullYear(), today.getMonth(), today.getDate())
  const gap = Math.round((t.getTime() - midnight(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000)
  if (gap <= 0) return { preset: 'today' }
  if (gap === 1) return { preset: 'yesterday' }
  const k = dayKey(d)
  return { preset: 'custom', start: k, end: k }
}

/** One day back or forward from the range's last day, never past today. */
export function stepDay(c: RangeChoice, now: number, dir: -1 | 1): RangeChoice {
  const last = new Date((rangeFor(c, now).to - 1) * 1000)
  return choiceForDay(midnight(last.getFullYear(), last.getMonth(), last.getDate() + dir), now)
}

/** False when the range already ends today. */
export function canStepForward(c: RangeChoice, now: number): boolean {
  return rangeFor(c, now).to < rangeFor({ preset: 'today' }, now).to
}

/** A click on a day's bar (YYYY-MM-DD). */
export function pickDay(day: string, now: number): RangeChoice {
  const [y, m, d] = day.split('-').map(Number)
  return choiceForDay(midnight(y, m - 1, d), now)
}
