import type { ResearchLink } from './api.ts'

/** Numbers read longer ago than this are stale. */
export const STALE_DAYS = 7

export type Platform = 'all' | 'shopee' | 'tiktok'

/** The page's criteria; a null number is not used. */
export interface ResearchFilter {
  q: string
  platform: Platform
  activeOnly: boolean
  freshOnly: boolean
  soldMin: number | null
  videosMin: number | null
  videosMax: number | null
  pctMin: number | null
  commissionMin: number | null
  creatorsMax: number | null
  priceMin: number | null
  priceMax: number | null
  ratingMin: number | null
}

export const NUMBER_KEYS = ['soldMin', 'videosMin', 'videosMax', 'pctMin', 'commissionMin', 'creatorsMax', 'priceMin', 'priceMax', 'ratingMin'] as const
export type NumberKey = (typeof NUMBER_KEYS)[number]

export const DEFAULT_FILTER: ResearchFilter = {
  q: '', platform: 'all', activeOnly: true, freshOnly: false,
  soldMin: null, videosMin: null, videosMax: null, pctMin: null, commissionMin: null,
  creatorsMax: null, priceMin: null, priceMax: null, ratingMin: null,
}

export const SORT_KEYS = ['sold_month', 'trend', 'revenue_month', 'price', 'commission_pct', 'commission', 'potential', 'creators', 'rating', 'videos', 'last_post', 'stats_at'] as const
export type SortKey = (typeof SORT_KEYS)[number]
export interface ResearchSort { by: SortKey; dir: 'asc' | 'desc' }
export const DEFAULT_SORT: ResearchSort = { by: 'sold_month', dir: 'desc' }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Commission per sale in rupiah: as read, else price × percentage; none with no offer. */
export function commissionRp(l: ResearchLink): number | null {
  const s = l.stats
  if (!s || s.no_offer) return null
  const rp = num(s.commission)
  if (rp !== null) return rp
  const price = num(s.price)
  const pct = num(s.commission_pct)
  return price !== null && pct !== null ? Math.round((price * pct) / 100) : null
}

/** What every sale of a month pays affiliates together: commission × sold a month (Rp). */
export function potential(l: ResearchLink): number | null {
  const rp = commissionRp(l)
  const sold = num(l.stats?.sold_month)
  return rp !== null && sold !== null ? rp * sold : null
}

/** Sold a month now against the reading of an earlier day; pct is null when that was 0. */
export function trend(l: ResearchLink): { delta: number; pct: number | null } | null {
  const now = num(l.stats?.sold_month)
  const before = num(l.prev_sold_month)
  if (now === null || before === null) return null
  return { delta: now - before, pct: before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null }
}

/** Read longer than STALE_DAYS ago (`now` in unix seconds). */
export function isStale(l: Pick<ResearchLink, 'stats_at'>, now: number): boolean {
  return l.stats_at != null && now - l.stats_at > STALE_DAYS * 86400
}

const atLeast = (v: number | null, min: number | null) => min === null || (v !== null && v >= min)
const atMost = (v: number | null, max: number | null) => max === null || (v !== null && v <= max)

export function matches(l: ResearchLink, f: ResearchFilter, now: number): boolean {
  const s = l.stats
  if (f.platform !== 'all' && l.platform !== f.platform) return false
  if (f.activeOnly && !l.active) return false
  if (f.freshOnly && (l.stats_at == null || isStale(l, now))) return false
  const q = f.q.trim().toLowerCase()
  if (q && ![l.item_title, l.product_name, l.seller, l.item_id].some((v) => (v ?? '').toLowerCase().includes(q))) return false
  return (
    atLeast(num(s?.sold_month), f.soldMin) &&
    atLeast(l.videos, f.videosMin) &&
    atMost(l.videos, f.videosMax) &&
    atLeast(s?.no_offer ? null : num(s?.commission_pct), f.pctMin) &&
    atLeast(commissionRp(l), f.commissionMin) &&
    atMost(num(s?.creators), f.creatorsMax) &&
    atLeast(num(s?.price), f.priceMin) &&
    atMost(num(s?.price), f.priceMax) &&
    atLeast(num(s?.rating), f.ratingMin)
  )
}

/** The value a column sorts by; null sorts last either way. */
export function sortValue(l: ResearchLink, by: SortKey): number | null {
  switch (by) {
    case 'trend': return trend(l)?.delta ?? null
    case 'commission': return commissionRp(l)
    case 'commission_pct': return l.stats?.no_offer ? null : num(l.stats?.commission_pct)
    case 'potential': return potential(l)
    case 'videos': return l.videos
    case 'last_post': return l.last_post
    case 'stats_at': return l.stats_at
    default: return num(l.stats?.[by])
  }
}

/** A sorted copy; ties keep the newest link first. */
export function sortRows(rows: ResearchLink[], s: ResearchSort): ResearchLink[] {
  const sign = s.dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = sortValue(a, s.by)
    const y = sortValue(b, s.by)
    if (x === null || y === null) return x === y ? b.created - a.created : x === null ? 1 : -1
    return (x - y) * sign || b.created - a.created
  })
}

/** "Belum digarap": links never used yet, the best paying first; other criteria kept. */
export function untapped(f: ResearchFilter): { filter: ResearchFilter; sort: ResearchSort } {
  return { filter: { ...f, videosMin: null, videosMax: 0 }, sort: { by: 'potential', dir: 'desc' } }
}

/** How many number criteria are set (the phone's filter button shows it). */
export function activeCount(f: ResearchFilter): number {
  return NUMBER_KEYS.filter((k) => f[k] !== null).length + (f.freshOnly ? 1 : 0) + (f.platform !== 'all' ? 1 : 0) + (f.activeOnly ? 0 : 1)
}

export const STATE_KEY = 'research.state'

/** The last filter and sort saved on this device; anything broken falls back to the defaults. */
export function loadState(raw: string | null): { filter: ResearchFilter; sort: ResearchSort } {
  let saved: { filter?: Record<string, unknown>; sort?: Record<string, unknown> } = {}
  try {
    const v = raw ? JSON.parse(raw) : {}
    if (v && typeof v === 'object') saved = v
  } catch { /* defaults */ }
  const f = saved.filter && typeof saved.filter === 'object' ? saved.filter : {}
  const filter: ResearchFilter = { ...DEFAULT_FILTER }
  for (const k of NUMBER_KEYS) filter[k] = num(f[k])
  if (typeof f.q === 'string') filter.q = f.q
  if (f.platform === 'shopee' || f.platform === 'tiktok' || f.platform === 'all') filter.platform = f.platform
  if (typeof f.activeOnly === 'boolean') filter.activeOnly = f.activeOnly
  if (typeof f.freshOnly === 'boolean') filter.freshOnly = f.freshOnly
  const s = saved.sort && typeof saved.sort === 'object' ? saved.sort : {}
  const sort: ResearchSort = (SORT_KEYS as readonly unknown[]).includes(s.by) && (s.dir === 'asc' || s.dir === 'desc')
    ? { by: s.by as SortKey, dir: s.dir }
    : DEFAULT_SORT
  return { filter, sort }
}

/** A number typed into a criterion. Whole numbers ignore dots and commas ("2.000" = 2000);
 *  decimals take either as the point ("4,5" = 4.5). Empty or not a number: null. */
export function parseNum(text: string, decimal: boolean): number | null {
  const t = text.trim()
  if (!t) return null
  const n = Number(decimal ? t.replace(',', '.') : t.replace(/[.,\s]/g, ''))
  return Number.isFinite(n) ? n : null
}

/** The picked links a task can be made for: those the filters still show, and only active ones
 *  (a turned-off link can't go on new reports), in the shown order. */
export function pickedShown(rows: ResearchLink[], picked: ReadonlySet<string>): string[] {
  return rows.filter((l) => l.active && picked.has(l.id)).map((l) => l.id)
}
