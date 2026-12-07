import type { LinkStats, Product, ProductLink } from './api.ts'
import { fmtNumber } from './i18n.ts'

/** One product's numbers for the Products table and its detail page, taken over its active
 *  Shopee links (a product sold by several shops has one link per shop). */
export interface ProductSummary {
  price: number | null // lowest price
  commission: number | null // highest Rp per sale (links with an offer)
  commissionPct: number | null // highest percentage
  soldMonth: number | null // highest sold a month
  soldTotal: number | null // highest sold in total
  creators: number | null // fewest creators (less competition)
  rating: number | null // best rating
  noOffer: boolean // every link read so far has no affiliate offer
  shopee: number // active Shopee links
  tiktok: number // active TikTok links
  posts: number // videos reported over every link
  shops: string[] // seller names, without repeats
}

const nums = (links: ProductLink[], k: keyof LinkStats): number[] =>
  links.map((l) => l.stats?.[k]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
const min = (a: number[]) => (a.length ? Math.min(...a) : null)
const max = (a: number[]) => (a.length ? Math.max(...a) : null)

export function summarize(p: Product): ProductSummary {
  const active = (p.links ?? []).filter((l) => l.active)
  const shopee = active.filter((l) => l.platform === 'shopee')
  const offered = shopee.filter((l) => !l.stats?.no_offer)
  const read = shopee.filter((l) => l.stats && (l.stats.no_offer || l.stats.commission != null || l.stats.commission_pct != null))
  return {
    price: min(nums(shopee, 'price')),
    commission: max(nums(offered, 'commission')),
    commissionPct: max(nums(offered, 'commission_pct')),
    soldMonth: max(nums(shopee, 'sold_month')),
    soldTotal: max(nums(shopee, 'sold_total')),
    creators: min(nums(shopee, 'creators')),
    rating: max(nums(shopee, 'rating')),
    noOffer: read.length > 0 && read.every((l) => l.stats?.no_offer),
    shopee: shopee.length,
    tiktok: active.length - shopee.length,
    posts: (p.links ?? []).reduce((n, l) => n + (l.posts ?? 0), 0),
    shops: [...new Set(shopee.map((l) => l.seller).filter((s): s is string => !!s))],
  }
}

/** Lowest and highest of some numbers (the same when there is one). */
export interface Range { lo: number; hi: number }
const range = (a: number[]): Range | null => (a.length ? { lo: Math.min(...a), hi: Math.max(...a) } : null)
const sum = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) : null)

/** A product over all its active Shopee links together, for the top of its detail page: prices
 *  and commissions as ranges, sales and creators added up (a creator on two shops counts twice),
 *  the rating weighted by each shop's total sales. */
export interface ProductOverall {
  price: Range | null
  commission: Range | null // Rp per sale, links with an offer
  commissionPct: Range | null
  soldMonth: number | null
  soldTotal: number | null
  creators: number | null
  creatorLinks: number // links the creator count adds up
  rating: number | null
  noOffer: boolean
  shopee: number
}

export function overall(p: Product): ProductOverall {
  const shopee = (p.links ?? []).filter((l) => l.active && l.platform === 'shopee')
  const offered = shopee.filter((l) => !l.stats?.no_offer)
  const read = shopee.filter((l) => l.stats && (l.stats.no_offer || l.stats.commission != null || l.stats.commission_pct != null))
  const rated = shopee
    .map((l) => ({ r: l.stats?.rating, w: l.stats?.sold_total }))
    .filter((x): x is { r: number; w: number | undefined } => typeof x.r === 'number' && Number.isFinite(x.r) && x.r > 0)
  const weight = (w: number | undefined) => (typeof w === 'number' && w > 0 ? w : 1)
  const wsum = rated.reduce((n, x) => n + weight(x.w), 0)
  return {
    price: range(nums(shopee, 'price')),
    commission: range(nums(offered, 'commission')),
    commissionPct: range(nums(offered, 'commission_pct')),
    soldMonth: sum(nums(shopee, 'sold_month')),
    soldTotal: sum(nums(shopee, 'sold_total')),
    creators: sum(nums(shopee, 'creators')),
    creatorLinks: nums(shopee, 'creators').length,
    rating: wsum ? rated.reduce((n, x) => n + x.r * weight(x.w), 0) / wsum : null,
    noOffer: read.length > 0 && read.every((l) => l.stats?.no_offer),
    shopee: shopee.length,
  }
}

/** "x" or "x – y" for a range, each end formatted by `f`. */
export function rangeText(r: Range, f: (n: number) => string): string {
  return r.lo === r.hi ? f(r.lo) : `${f(r.lo)} – ${f(r.hi)}`
}

export type ProductSort = 'name' | 'price' | 'commission' | 'sold_month' | 'creators' | 'links' | 'videos' | 'added'
export type SortDir = 'asc' | 'desc'
export interface SortState { key: ProductSort; dir: SortDir }

export const DEFAULT_SORT: SortState = { key: 'added', dir: 'desc' }
export const SORT_KEYS: ProductSort[] = ['name', 'price', 'commission', 'sold_month', 'creators', 'links', 'videos', 'added']

/** The direction a column sorts in on its first click: names A-Z, cheapest and least competed
 *  first, every other number biggest first. */
export function firstDir(key: ProductSort): SortDir {
  return key === 'name' || key === 'price' || key === 'creators' ? 'asc' : 'desc'
}

/** Clicking a header: the same column flips, another column starts in its first direction. */
export function nextSort(cur: SortState, key: ProductSort): SortState {
  return cur.key === key ? { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: firstDir(key) }
}

/** A saved sort ("price:asc"), or the default when it is missing or unknown. */
export function parseSort(s: string | null | undefined): SortState {
  const [key, dir] = (s ?? '').split(':')
  return SORT_KEYS.includes(key as ProductSort) && (dir === 'asc' || dir === 'desc') ? { key: key as ProductSort, dir } : DEFAULT_SORT
}

type Row = { p: Product; s: ProductSummary }

function value(r: Row, key: ProductSort): number | string | null {
  switch (key) {
    case 'name': return (r.p.name || '').trim().toLocaleLowerCase() || null
    case 'price': return r.s.price
    case 'commission': return r.s.commission ?? r.s.commissionPct
    case 'sold_month': return r.s.soldMonth
    case 'creators': return r.s.creators
    case 'links': return r.s.shopee + r.s.tiktok
    case 'videos': return r.p.n_done ?? 0
    case 'added': return r.p.created ?? null
  }
}

/** A sorted copy. Products without the number go last in both directions; ties keep the
 *  newest added first. */
export function sortProducts<T extends Row>(rows: T[], { key, dir }: SortState): T[] {
  const sign = dir === 'asc' ? 1 : -1
  const added = (r: Row) => r.p.created ?? 0
  return [...rows].sort((a, b) => {
    const va = value(a, key)
    const vb = value(b, key)
    if (va === null || vb === null) return va === vb ? added(b) - added(a) : va === null ? 1 : -1
    const c = typeof va === 'string' ? va.localeCompare(vb as string) : va - (vb as number)
    return c * sign || added(b) - added(a)
  })
}

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Every typed word is in the name, cover title, Shopee title, id or a shop name. */
export function matchProduct(p: Product, q: string): boolean {
  const words = fold(q).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = fold([p.name, p.cover_title, p.title, p.id, ...(p.links ?? []).map((l) => l.seller)].filter(Boolean).join(' '))
  return words.every((w) => hay.includes(w))
}

/** Rupiah and counts group with dots in both languages, as on Shopee. */
export const rp = (n: number) => `Rp${fmtNumber(n, undefined, 'id')}`
export const count = (n: number) => fmtNumber(n, undefined, 'id')
/** The percentage follows the language (1.5% / 1,5%). */
export const pct = (n: number) => `${fmtNumber(n, { maximumFractionDigits: 2 })}%`

/** "s.shopee.co.id/abc123": a link without its scheme and leading www, for small print. */
export function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '')
}
