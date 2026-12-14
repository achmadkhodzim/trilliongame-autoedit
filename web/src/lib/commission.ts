// Komisi page helpers and the types of GET /api/commission/summary (see backend/app/commission.py).
import { dayKey, type Range, type RangeChoice } from './dateRange.ts'

export type Channel = 'live' | 'video' | 'social' | 'other'
export type Lang = 'en' | 'id'

export interface CommissionSource {
  id: string
  name: string
  account_id: string | null
  account_name: string | null
  lines: number
  first: string | null // CSV local time, YYYY-MM-DD HH:MM:SS
  last: string | null
  updated: number | null // epoch seconds
}

export interface UploadResult {
  source: string // a source id, or "peek"
  new: number
  updated: number
  same: number
  lines: number
  first: string | null
  last: string | null
}

export interface Tiles {
  orders: number
  items_sold: number
  sales: number
  commission: number
  rate: number
  new_buyers: number
  cancelled_lines: number
  cancelled_orders: number
  cancelled_value: number
  refund: number
  unpaid_orders: number
  unpaid_sales: number
  mine_commission: number | null
  matched_products: number | null
}

export interface SeriesPoint {
  key: string // "HH" for unit hour, "YYYY-MM-DD" for unit day
  sales: number
  commission: number
  orders: number
  items_sold?: number // missing from a server older than this page
  new_buyers?: number
}

export interface HeatCell {
  day: string
  hour: number
  orders: number
}

export interface PctGroup {
  pct: number
  sales: number
  commission: number
  items: number
  stores: number
}

export interface ChannelRow {
  channel: Channel
  raw: string[]
  sales: number
  commission: number
  orders: number
  items_sold?: number // missing from a server older than this page
  new_buyers?: number
}

export interface StoreRow {
  shop_id: string
  name: string
  type: string
  products: number
  sold: number
  sales: number
  commission: number
  rate: number
  cancelled: number
}

export interface AppMatch {
  product_id: string
  name: string
  videos: number
  posted: number
  helper_pct: number | null
}

export interface ProductRow {
  item_id: string
  shop_id: string
  name: string
  store: string
  l2: string
  pct: number
  pct_lo: number
  pct_hi: number
  sold: number
  sales: number
  commission: number
  rate: number
  cancelled: number
  app: AppMatch | null
}

export interface CategoryRow {
  name: string
  sales: number
  commission: number
}

export interface OfferRow {
  offer: string
  sales: number
  commission: number
}

export type DelayBucket = '1m' | '5m' | '15m' | '1h' | '1d' | 'more'

export interface DelayRow {
  bucket: DelayBucket
  orders: number
}

export interface CommissionSummary {
  tiles: Tiles
  prev: Tiles | null // null when the previous period is not fully in the data
  series: { unit: 'hour' | 'day'; points: SeriesPoint[] }
  heatmap: HeatCell[] | null // only for day series
  pct_groups: PctGroup[]
  channels: ChannelRow[]
  split: { shopee: number; xtra: number }
  stores: StoreRow[]
  categories: CategoryRow[]
  offers: OfferRow[]
  delay: DelayRow[]
  products: ProductRow[]
  filters: {
    stores: { shop_id: string; name: string }[]
    l1: string[]
    l2: Record<string, string[]> // L2 values under each L1
    offers: string[]
  }
  source: {
    id: string // a source id, "all" or "peek"
    name: string
    account_id: string | null
    matched: boolean // app-match columns, "mine" filter and tile are on
    first: string | null
    last: string | null
  }
  range: { since: string | null; until: string | null }
}

export const STATUSES = ['pending', 'completed', 'unpaid', 'cancelled'] as const
export type Status = (typeof STATUSES)[number]

/** The L2 choices under the picked L1; none until an L1 is picked. */
export function l2Options(f: CommissionSummary['filters'], l1?: string): string[] {
  return (l1 && f.l2?.[l1]) || []
}

/** A commission-rate filter: `min`/`max` inclusive, `lt` exclusive. A bar click is min = max. */
export interface PctFilter {
  min?: number
  max?: number
  lt?: number
}

export interface CommissionFilters {
  source: string
  range: Range | null
  shop_id?: string
  l1?: string
  l2?: string
  status?: Status
  offer?: string
  buyer?: 'new' | 'existing'
  pct?: PctFilter
  channel?: Channel
  mine?: boolean
  unit?: 'day' // always daily points, even for a single day (the calendar)
}

/** How many narrowing filters are on (the badge on the phone's Filter button). */
export function activeFilterCount(f: CommissionFilters): number {
  return [f.shop_id, f.l1, f.l2, f.status, f.offer, f.buyer, f.channel, f.pct, f.mine].filter(Boolean).length
}

/** The summary request. Empty values are left out; `mine` goes only for a source that has matching. */
export function summaryUrl(f: CommissionFilters, matched: boolean): string {
  const q = new URLSearchParams({ source: f.source })
  if (f.range) {
    q.set('since', String(f.range.from))
    q.set('until', String(f.range.to))
  }
  for (const k of ['shop_id', 'l1', 'l2', 'status', 'offer', 'buyer', 'channel'] as const) {
    const v = f[k]
    if (v) q.set(k, v)
  }
  if (f.pct) {
    if (f.pct.min != null) q.set('pct_min', String(f.pct.min))
    if (f.pct.max != null) q.set('pct_max', String(f.pct.max))
    if (f.pct.lt != null) q.set('pct_lt', String(f.pct.lt))
  }
  if (matched && f.mine) q.set('mine', '1')
  if (f.unit) q.set('unit', f.unit)
  return `/api/commission/summary?${q.toString()}`
}

function oneDecimal(n: number, lang: Lang): string {
  const s = n.toFixed(1).replace(/\.0$/, '')
  return lang === 'id' ? s.replace('.', ',') : s
}

/** Short rupiah for tiles and chart axes: Rp30,5 jt / Rp161,8 rb / Rp1,2 M (id), Rp30.5M / Rp161.8k / Rp1.2B (en). */
export function rpShort(n: number, lang: Lang): string {
  const a = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  const units: [number, string][] =
    lang === 'id'
      ? [[1e9, ' M'], [1e6, ' jt'], [1e3, ' rb']]
      : [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']]
  for (const [lim, suffix] of units) {
    if (a >= lim) return `${sign}Rp${oneDecimal(a / lim, lang)}${suffix}`
  }
  return `${sign}Rp${Math.round(a)}`
}

/** A percentage with at most one decimal: 13,5% (id), 13.5% (en), 18%. */
export function pctText(n: number, lang: Lang): string {
  return `${oneDecimal(n, lang)}%`
}

/** The exact commission rate as in the report, no rounding: 18%, 2,5%, 22,01% (id) / 2.5% (en). */
/** Owner's commission bands: red under 6%, yellow 6–12%, green above 12%. */
export function pctTier(rate: number): 'bad' | 'warn' | 'ok' {
  if (rate < 6) return 'bad'
  if (rate <= 12) return 'warn'
  return 'ok'
}

export function ratePct(n: number, lang: Lang): string {
  return `${rateNumber(n, lang)}%`
}

/** The exact rate without the percent sign (chart axis labels). */
export function rateNumber(n: number, lang: Lang): string {
  const s = String(Math.round(n * 100) / 100)
  return lang === 'id' ? s.replace('.', ',') : s
}

/** Which bars of the % chart get an axis label: first and last, then all (up to 12 bars) or the top 6 by sales; a label is dropped when it would sit within ~28px of a kept one. */
export function axisLabelSet(rows: { sales: number }[], width = 280): Set<number> {
  const n = rows.length
  const order = n <= 12
    ? [0, n - 1, ...rows.map((_, i) => i)]
    : [0, n - 1, ...rows.map((r, i) => ({ i, s: r.sales })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, 6).map((x) => x.i)]
  const minGap = Math.max(1, Math.ceil((n * 28) / Math.max(width, 1)))
  const kept: number[] = []
  for (const i of order) {
    if (i < 0 || i >= n || kept.includes(i) || kept.some((k) => Math.abs(k - i) < minGap)) continue
    kept.push(i)
  }
  return new Set(kept)
}

/** Change against the previous period in percent; null when there is nothing to compare with. */
export function deltaPct(now: number, prev: number | null | undefined): number | null {
  if (prev == null || prev === 0) return null
  return ((now - prev) / prev) * 100
}

/** One store's products, most commission first. */
export function storeProducts(rows: ProductRow[], shopId: string): ProductRow[] {
  return rows.filter((r) => r.shop_id === shopId).sort((a, b) => b.commission - a.commission)
}

const has = (q: string, ...fields: string[]) => {
  const n = q.trim().toLowerCase()
  return !n || fields.some((f) => f.toLowerCase().includes(n))
}

/** Products whose name or store contains the text (case-insensitive); empty text keeps all. */
export function searchProducts(rows: ProductRow[], q: string): ProductRow[] {
  return rows.filter((r) => has(q, r.name, r.store))
}

/** Stores whose name or type contains the text. */
export function searchStores(rows: StoreRow[], q: string): StoreRow[] {
  return rows.filter((r) => has(q, r.name, r.type))
}

/** A sorted copy. Missing values (null) go last either way; ties keep their order. */
export function sortRows<T>(rows: T[], get: (r: T) => number | string | null, dir: 'asc' | 'desc'): T[] {
  const m = dir === 'asc' ? 1 : -1
  return rows
    .map((r, i) => ({ r, i, v: get(r) }))
    .sort((a, b) => {
      if (a.v == null || b.v == null) return a.v == null ? (b.v == null ? a.i - b.i : 1) : -1
      const c = typeof a.v === 'string' || typeof b.v === 'string' ? String(a.v).localeCompare(String(b.v)) : a.v - b.v
      return c ? c * m : a.i - b.i
    })
    .map((x) => x.r)
}

/** The helper's rate when it differs from the report's rate, else null. */
export function helperGap(app: { helper_pct: number | null } | null, pct: number): number | null {
  if (!app || app.helper_pct == null) return null
  const h = Math.round(app.helper_pct * 100) / 100
  return h !== pct ? h : null
}

/** The link that "Add to Products" sends to the import queue. */
export function productLink(r: { shop_id: string; item_id: string }): string {
  return `https://shopee.co.id/product/${r.shop_id}/${r.item_id}`
}

export const PCT_PRESETS: { key: string; filter: PctFilter | null }[] = [
  { key: 'all', filter: null },
  { key: 'p0', filter: { min: 0, max: 0 } },
  { key: 'u10', filter: { min: 0.01, lt: 10 } },
  { key: 'p10_15', filter: { min: 10, lt: 15 } },
  { key: 'p15', filter: { min: 15 } },
]

const same = (a: PctFilter, b: PctFilter) => a.min === b.min && a.max === b.max && a.lt === b.lt

/** The preset a filter equals, if any. */
export function pctPresetKey(f: PctFilter | undefined): string | null {
  if (!f) return 'all'
  return PCT_PRESETS.find((p) => p.filter && same(p.filter, f))?.key ?? null
}

/** The `pct` URL param: a preset key, or one exact rate ("2.5"); null for no filter. */
export function pctParam(f: PctFilter | null | undefined): string | null {
  if (!f) return null
  const key = pctPresetKey(f)
  if (key && key !== 'all') return key === 'p0' ? '0' : key
  return f.min != null && f.min === f.max ? String(f.min) : null
}

const OLD_PCT: Record<string, PctFilter> = {
  '1-9': { min: 0.01, lt: 10 },
  '10-14': { min: 10, lt: 15 },
  '15-100': { min: 15 },
}

/** Reads the `pct` URL param, old "a-b" links included. Unknown text means no filter. */
export function parsePctParam(text: string | null | undefined): PctFilter | undefined {
  if (!text) return undefined
  const preset = PCT_PRESETS.find((p) => p.filter && p.key === text)
  if (preset?.filter) return preset.filter
  if (/^\d+(\.\d+)?$/.test(text)) return { min: Number(text), max: Number(text) }
  if (OLD_PCT[text]) return OLD_PCT[text]
  const m = /^(\d+)-(\d+)$/.exec(text)
  return m && m[1] === m[2] ? { min: Number(m[1]), max: Number(m[1]) } : undefined
}

export type UploadTarget =
  | { kind: 'account'; id: string }
  | { kind: 'source'; id: string }
  | { kind: 'new'; name: string }
  | { kind: 'peek' }

/** The `target` form field of POST /api/commission/upload. */
export function targetValue(t: UploadTarget): string {
  return t.kind === 'peek' ? 'peek' : t.kind === 'new' ? `new:${t.name}` : `${t.kind}:${t.id}`
}

// ---- calendar (Kalender) month logic

export interface YearMonth {
  year: number
  month: number // 0-11
}

/** A month's request bounds, epoch seconds: `since` is its first midnight, `until` the next month's (exclusive, like the page range). */
export function monthBounds(year: number, month: number): { since: number; until: number } {
  return { since: new Date(year, month, 1).getTime() / 1000, until: new Date(year, month + 1, 1).getTime() / 1000 }
}

/** The days of a month as YYYY-MM-DD, and how many empty cells come first in a Monday-first week. */
export function monthCells(year: number, month: number): { blanks: number; days: string[] } {
  const n = new Date(year, month + 1, 0).getDate()
  const days = Array.from({ length: n }, (_, i) => dayKey(new Date(year, month, i + 1)))
  return { blanks: (new Date(year, month, 1).getDay() + 6) % 7, days }
}

export function shiftMonth(m: YearMonth, by: number): YearMonth {
  const d = new Date(m.year, m.month + by, 1)
  return { year: d.getFullYear(), month: d.getMonth() }
}

/** The month of a CSV local time "YYYY-MM-DD HH:MM:SS"; null when there is none. */
export function monthOfCsv(s: string | null | undefined): YearMonth | null {
  const m = /^(\d{4})-(\d{2})-/.exec(s ?? '')
  return m ? { year: +m[1], month: +m[2] - 1 } : null
}

/** The day with the most commission; null when no day has any. */
export function bestDay(points: SeriesPoint[]): SeriesPoint | null {
  let best: SeriesPoint | null = null
  for (const p of points) if (p.commission > (best?.commission ?? 0)) best = p
  return best
}

/** Month totals; the per-day average counts only days that had orders. */
export function monthStats(points: SeriesPoint[]): { commission: number; orders: number; activeDays: number; perDay: number } {
  const commission = points.reduce((a, p) => a + p.commission, 0)
  const orders = points.reduce((a, p) => a + p.orders, 0)
  const activeDays = points.filter((p) => p.orders > 0).length
  return { commission, orders, activeDays, perDay: activeDays ? commission / activeDays : 0 }
}

/** A single day as the page's custom date range. */
export function dayChoice(key: string): RangeChoice {
  return { preset: 'custom', start: key, end: key }
}

/** One date, a span inside one month, or a span across months (for the header line). */
export function dateShape(a: Date, b: Date): 'day' | 'month' | 'span' {
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) return a.getDate() === b.getDate() ? 'day' : 'month'
  return 'span'
}

/** The day x hour heatmap is only readable for 2 to 31 days. */
export function heatmapFits(days: number): boolean {
  return days >= 2
}

/** The calendar's days: the daily points (the request asks for `unit=day`) that fall in the month. */
export function monthDays(s: { series: CommissionSummary['series'] }, ym: YearMonth): SeriesPoint[] {
  const prefix = `${ym.year}-${String(ym.month + 1).padStart(2, '0')}-`
  return s.series.unit === 'day' ? s.series.points.filter((p) => p.key.startsWith(prefix)) : []
}

/** The Komisi period, Shopee style: presets count back from the last day in the file (not today), so an
 *  older upload never opens empty; "custom" is a picked span of days (YYYY-MM-DD, both included). */
export type PeriodPreset = 'last' | '7d' | '15d' | '30d' | 'custom'
export interface Period {
  preset: PeriodPreset
  start?: string
  end?: string
}
export const PERIOD_PRESETS: PeriodPreset[] = ['last', '7d', '15d', '30d']
/** The longest span the picker allows: longer ones made the summary slow and the daily chart unreadable. */
export const MAX_SPAN_DAYS = 90
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

/** After the first tap, the days that may end the span: up to 90 days either way, never past the file. */
export function spanWindow(first: string, lastDay: string): { min: string; max: string } {
  const f = dayOf(first) ?? new Date()
  const max = dayKey(addDays(f, MAX_SPAN_DAYS - 1))
  return { min: dayKey(addDays(f, -(MAX_SPAN_DAYS - 1))), max: max < lastDay ? max : lastDay }
}
const DEFAULT_PERIOD: Period = { preset: '30d' }

/** The period saved on this device; anything else (nothing, junk, the old "all") opens the last 30 days. */
export function readPeriod(raw: string | null): Period {
  try {
    const p = JSON.parse(raw ?? '') as Period
    if (p && ([...PERIOD_PRESETS, 'custom'] as string[]).includes(p.preset)) return p
  } catch { /* nothing saved */ }
  return { ...DEFAULT_PERIOD }
}
const PRESET_DAYS: Partial<Record<PeriodPreset, number>> = { last: 1, '7d': 7, '15d': 15, '30d': 30 }

function dayOf(s?: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '')
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null
}

/** The first and last day a period covers. */
export function periodDays(p: Period, lastDay: string): { start: string; end: string } {
  const last = dayOf(lastDay) ?? new Date()
  if (p.preset === 'custom') {
    let a = dayOf(p.start)
    let b = dayOf(p.end) ?? a
    if (!a || !b) return { start: dayKey(last), end: dayKey(last) }
    if (a > b) [a, b] = [b, a]
    const earliest = addDays(b, -(MAX_SPAN_DAYS - 1))
    return { start: dayKey(a < earliest ? earliest : a), end: dayKey(b) }
  }
  const n = PRESET_DAYS[p.preset] ?? 1
  return { start: dayKey(new Date(last.getFullYear(), last.getMonth(), last.getDate() - (n - 1))), end: dayKey(last) }
}

/** Those days as epoch seconds: from the first midnight to the one after the last day. */
export function dayRange(d: { start: string; end: string }): Range {
  const a = dayOf(d.start)!
  const b = dayOf(d.end)!
  return { from: a.getTime() / 1000, to: new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1).getTime() / 1000 }
}

/** Short numbers as Shopee writes them: 479, 15,8RB, 58,1JT, 1,2M (id) / 15.8K, 58.1M, 1.2B (en). */
export function shortNum(n: number, lang: Lang): string {
  const a = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  const units: [number, string][] = lang === 'id' ? [[1e9, 'M'], [1e6, 'JT'], [1e3, 'RB']] : [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]
  for (const [lim, suffix] of units) if (a >= lim) return `${sign}${oneDecimal(a / lim, lang)}${suffix}`
  return `${sign}${Math.round(a)}`
}

/** A change in percent with two decimals and its sign: -66,13% / +15.97%. */
export function signedPct(d: number, lang: Lang): string {
  const s = Math.abs(d).toFixed(2)
  const r = Number(s) === 0 ? '' : d > 0 ? '+' : '-'
  return `${r}${lang === 'id' ? s.replace('.', ',') : s}%`
}

/** Which days of the period count for the per-hour chart. */
export type DayGroup = 'all' | 'weekday' | 'weekend'
export interface HourStat {
  hour: number
  typical: number // the median day's orders in this hour (0 when most days have none)
  total: number
  peak: { day: string; orders: number } | null // the busiest day in this hour
  days: number // how many days were counted
}

/** Orders per hour of a usual day: per hour the median over every counted day (days without orders
 *  count as 0), so a single promo day shows in the total and the peak but cannot move the bars. */
export function hourStats(cells: HeatCell[], days: string[], group: DayGroup): HourStat[] {
  const weekend = (d: string) => [0, 6].includes(new Date(`${d}T00:00:00`).getDay())
  const counted = days.filter((d) => group === 'all' || (group === 'weekend') === weekend(d))
  const keep = new Set(counted)
  const by = new Map<string, number>()
  for (const c of cells) if (keep.has(c.day)) by.set(`${c.day}|${c.hour}`, c.orders)
  return Array.from({ length: 24 }, (_, hour) => {
    const per = counted.map((d) => ({ day: d, orders: by.get(`${d}|${hour}`) ?? 0 }))
    const sorted = per.map((p) => p.orders).sort((a, b) => a - b)
    const mid = sorted.length >> 1
    const typical = !sorted.length ? 0 : sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
    const top = per.reduce<{ day: string; orders: number } | null>((m, p) => (p.orders > (m?.orders ?? 0) ? p : m), null)
    return { hour, typical, total: sorted.reduce((a, b) => a + b, 0), peak: top, days: counted.length }
  })
}

/** The `n` busiest hours: highest usual count first, the total breaks ties; hours usually empty never count. */
export function busiestHours(stats: HourStat[], n: number): number[] {
  return stats
    .filter((s) => s.typical > 0)
    .sort((a, b) => b.typical - a.typical || b.total - a.total)
    .slice(0, n)
    .map((s) => s.hour)
}

export type PctMeasure = 'commission' | 'sales'
export interface PctBand {
  tier: 'bad' | 'warn' | 'ok'
  value: number
  share: number // 0..1 of the period's total on that measure
}

/** The owner's three bands (red under 6%, yellow 6–12%, green above), each with its rupiah and share. */
export function pctBands(groups: PctGroup[], measure: PctMeasure): PctBand[] {
  const sum = { bad: 0, warn: 0, ok: 0 }
  for (const g of groups) sum[pctTier(g.pct)] += g[measure]
  const total = sum.bad + sum.warn + sum.ok
  return (['bad', 'warn', 'ok'] as const).map((tier) => ({ tier, value: sum[tier], share: total ? sum[tier] / total : 0 }))
}

/** Rates biggest first on the measure; equal ones by the lower rate first. */
export function rankRates(groups: PctGroup[], measure: PctMeasure): PctGroup[] {
  return [...groups].sort((a, b) => b[measure] - a[measure] || a.pct - b.pct)
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** A whole calendar month as a day span, its end cut at the file's last day; null for months after it. */
export function monthSpan(m: YearMonth, lastDay: string): { start: string; end: string } | null {
  const start = `${m.year}-${pad2(m.month + 1)}-01`
  if (start > lastDay) return null
  const end = `${m.year}-${pad2(m.month + 1)}-${pad2(new Date(m.year, m.month + 1, 0).getDate())}`
  return { start, end: end < lastDay ? end : lastDay }
}

/** The month a span covers when it is exactly monthSpan of that month, else null. */
export function spanMonth(d: { start: string; end: string }, lastDay: string): YearMonth | null {
  const m = { year: +d.start.slice(0, 4), month: +d.start.slice(5, 7) - 1 }
  const s = monthSpan(m, lastDay)
  return s && s.start === d.start && s.end === d.end ? m : null
}
