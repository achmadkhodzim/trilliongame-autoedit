// Komisi page helpers and the types of GET /api/commission/summary (see backend/app/commission.py).
import type { Range } from './dateRange.ts'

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
  cancel_rate: number
  cancelled_lines: number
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
  cancel_rate: number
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
  cancel_rate: number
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

export interface CommissionFilters {
  source: string
  range: Range | null
  shop_id?: string
  l1?: string
  l2?: string
  status?: Status
  offer?: string
  buyer?: 'new' | 'existing'
  pct?: [number, number]
  channel?: Channel
  mine?: boolean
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
    q.set('pct_min', String(f.pct[0]))
    q.set('pct_max', String(f.pct[1]))
  }
  if (matched && f.mine) q.set('mine', '1')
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

/** The helper's rate (rounded) when it differs from the report's rate, else null. */
export function helperGap(app: { helper_pct: number | null } | null, pct: number): number | null {
  if (!app || app.helper_pct == null) return null
  const h = Math.round(app.helper_pct)
  return h !== pct ? h : null
}

/** The link that "Add to Products" sends to the import queue. */
export function productLink(r: { shop_id: string; item_id: string }): string {
  return `https://shopee.co.id/product/${r.shop_id}/${r.item_id}`
}

export const PCT_PRESETS: { key: string; range: [number, number] | null }[] = [
  { key: 'all', range: null },
  { key: 'p0', range: [0, 0] },
  { key: 'p1_9', range: [1, 9] },
  { key: 'p10_14', range: [10, 14] },
  { key: 'p15', range: [15, 100] },
]

export type UploadTarget =
  | { kind: 'account'; id: string }
  | { kind: 'source'; id: string }
  | { kind: 'new'; name: string }
  | { kind: 'peek' }

/** The `target` form field of POST /api/commission/upload. */
export function targetValue(t: UploadTarget): string {
  return t.kind === 'peek' ? 'peek' : t.kind === 'new' ? `new:${t.name}` : `${t.kind}:${t.id}`
}
