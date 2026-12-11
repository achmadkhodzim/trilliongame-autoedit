import { useQuery } from '@tanstack/react-query'
import { accountParam, useActiveAccount } from './activeAccount.ts'
import { api, type Product, type ProductLink } from './api.ts'
import { isOfficial, sellerKey } from './linkPicker.ts'

type Use = { videos: number; last_post: number | null }
/** The server's posted-video counts per seller key (distinct videos, inactive links included). */
export type SellerCounts = Record<string, Use & { products: Record<string, Use> }>

export interface Range { min: number; max: number }
/** The money numbers of a set of links. Every field is null when no link has data for it. */
export interface Money {
  commission: number | null // Rp per sale, the highest
  commissionPct: Range | null
  sold: number | null // per month, summed
  creators: number | null // the busiest link, not a sum
  price: Range | null
  rating: number | null // weighted by sold per month
}

export interface SellerProduct { product: Product; links: ProductLink[]; activeLinks: number; unused: number; videos: number; lastPost: number | null; money: Money; best: ProductLink | null }
export interface SellerRow {
  key: string
  name: string
  location: string | null
  products: SellerProduct[]
  links: number // active links
  unusedLinks: number // active links no video has used
  videos: number
  lastPost: number | null
  official: boolean
  hasUnused: boolean // an active link no video has used
  money: Money
}

export type SellerSort = 'commission' | 'sold' | 'videos' | 'unused' | 'last_used' | 'name'
export type SellerChip = 'official' | 'never' | 'unused'
export const SELLERS_SHOWN = 20
export const PRODUCTS_SHOWN = 10

const finite = (n: number | undefined | null): n is number => typeof n === 'number' && Number.isFinite(n)
const range = (xs: number[]): Range | null => (xs.length ? { min: Math.min(...xs), max: Math.max(...xs) } : null)
const maxOf = (xs: number[]): number | null => (xs.length ? Math.max(...xs) : null)

/** The money numbers of the ACTIVE links among these; a link with no_offer gives no commission. */
export function linkMoney(links: ProductLink[]): Money {
  const act = links.filter((l) => l.active)
  const st = act.map((l) => l.stats).filter((s): s is NonNullable<ProductLink['stats']> => !!s)
  const offer = st.filter((s) => !s.no_offer)
  const sold = st.map((s) => s.sold_month).filter(finite)
  const rated = st.filter((s) => finite(s.rating))
  const weight = (s: (typeof st)[number]) => (finite(s.sold_month) ? s.sold_month : 1)
  const total = rated.reduce((n, s) => n + weight(s), 0)
  const rating = rated.length ? (total > 0 ? rated.reduce((n, s) => n + (s.rating as number) * weight(s), 0) / total : rated.reduce((n, s) => n + (s.rating as number), 0) / rated.length) : null
  return {
    commission: maxOf(offer.map((s) => s.commission).filter(finite)),
    commissionPct: range(offer.map((s) => s.commission_pct).filter(finite)),
    sold: sold.length ? sold.reduce((n, x) => n + x, 0) : null,
    creators: maxOf(st.map((s) => s.creators).filter(finite)),
    price: range(st.map((s) => s.price).filter(finite)),
    rating,
  }
}

/** The active link with the highest commission (no_offer and missing rank last); a tie goes to the higher sold per month. */
export function bestLink(links: ProductLink[]): ProductLink | null {
  const com = (l: ProductLink) => (l.stats?.no_offer || !finite(l.stats?.commission) ? -Infinity : (l.stats.commission as number))
  const sold = (l: ProductLink) => l.stats?.sold_month ?? 0
  let best: ProductLink | null = null
  for (const l of links) {
    if (!l.active) continue
    if (!best || com(l) > com(best) || (com(l) === com(best) && sold(l) > sold(best))) best = l
  }
  return best
}

const nullsLast = (a: number | null, b: number | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : b - a) // bigger first

/** One row per seller (shop), each with its products and links; videos come from the server counts. */
export function sellerRows(products: Product[], counts: SellerCounts): SellerRow[] {
  const rows = new Map<string, SellerRow & { shop: string | null }>()
  const empty: Money = { commission: null, commissionPct: null, sold: null, creators: null, price: null, rating: null }
  for (const p of products) {
    for (const l of p.links ?? []) {
      const key = sellerKey(l)
      let r = rows.get(key)
      if (!r) {
        const c = counts[key]
        rows.set(key, (r = { key, name: '', location: null, products: [], links: 0, unusedLinks: 0, videos: c?.videos ?? 0, lastPost: c?.last_post ?? null, official: false, hasUnused: false, money: empty, shop: null }))
      }
      if (!r.name && l.seller?.trim()) r.name = l.seller.trim()
      if (!r.shop && l.shop_id) r.shop = l.shop_id
      if (!r.location && l.stats?.location) r.location = l.stats.location
      let sp = r.products.find((x) => x.product.id === p.id)
      if (!sp) {
        const pc = counts[key]?.products?.[p.id]
        r.products.push((sp = { product: p, links: [], activeLinks: 0, unused: 0, videos: pc?.videos ?? 0, lastPost: pc?.last_post ?? null, money: empty, best: null }))
      }
      sp.links.push(l)
      if (l.active) {
        sp.activeLinks += 1
        r.links += 1
        if ((l.posts ?? 0) === 0) {
          r.hasUnused = true
          r.unusedLinks += 1
          sp.unused += 1
        }
      }
    }
  }
  return [...rows.values()].map(({ shop, ...r }) => {
    const name = r.name || shop || r.key.replace(/^[^:]*:(name:)?/, '')
    const products = r.products.map((sp) => ({ ...sp, money: linkMoney(sp.links), best: bestLink(sp.links) }))
    products.sort((a, b) => nullsLast(a.money.commission, b.money.commission) || (b.money.sold ?? 0) - (a.money.sold ?? 0) || (a.product.name ?? '').localeCompare(b.product.name ?? '', 'id', { sensitivity: 'base' }))
    return { ...r, name, products, official: isOfficial(name), money: linkMoney(products.flatMap((sp) => sp.links)) }
  })
}

/** Rows whose name, or any product name, contains the query and that pass every chip; order kept. "never" means no posted video. */
export function filterSellers(rows: SellerRow[], query: string, chips: SellerChip[]): SellerRow[] {
  const q = query.trim().toLowerCase()
  const pass = (r: SellerRow, c: SellerChip) => (c === 'official' ? r.official : c === 'never' ? r.videos === 0 : r.hasUnused)
  return rows.filter((r) => (!q || r.name.toLowerCase().includes(q) || r.products.some((p) => (p.product.name ?? '').toLowerCase().includes(q))) && chips.every((c) => pass(r, c)))
}

/** Numbers biggest first (a missing number last), names A to Z; ties by name. */
export function sortSellers(rows: SellerRow[], by: SellerSort): SellerRow[] {
  const byName = (a: SellerRow, b: SellerRow) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' })
  const num: Record<Exclude<SellerSort, 'name'>, (r: SellerRow) => number | null> = {
    commission: (r) => r.money.commission,
    sold: (r) => r.money.sold,
    videos: (r) => r.videos,
    unused: (r) => r.unusedLinks,
    last_used: (r) => r.lastPost,
  }
  return [...rows].sort((a, b) => (by === 'name' ? 0 : nullsLast(num[by](a), num[by](b))) || byName(a, b))
}

export interface SellerTiles {
  shops: number
  used: number | null // null until the counts are ready
  never: number | null
  unusedLinks: number
  unusedShops: number
  topCommission: { value: number; name: string; row: SellerRow } | null
  bestSeller: { value: number; name: string; row: SellerRow } | null
}

/** The four tiles over all of the account's shops. */
export function sellerTiles(rows: SellerRow[], ready: boolean): SellerTiles {
  const top = (get: (r: SellerRow) => number | null) => {
    let best: { value: number; name: string; row: SellerRow } | null = null
    for (const r of rows) {
      const v = get(r)
      if (v !== null && (!best || v > best.value)) best = { value: v, name: r.name, row: r }
    }
    return best
  }
  const used = rows.filter((r) => r.videos > 0).length
  return {
    shops: rows.length,
    used: ready ? used : null,
    never: ready ? rows.length - used : null,
    unusedLinks: rows.reduce((n, r) => n + r.unusedLinks, 0),
    unusedShops: rows.filter((r) => r.unusedLinks > 0).length,
    topCommission: top((r) => r.money.commission),
    bestSeller: top((r) => r.money.sold),
  }
}

/** Peluang: shops never posted that have an active link, highest commission first. Empty until the counts are ready. */
export function opportunities(rows: SellerRow[], ready: boolean, limit = 4): SellerRow[] {
  if (!ready) return []
  const byName = (a: SellerRow, b: SellerRow) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' })
  return rows
    .filter((r) => r.videos === 0 && r.links > 0)
    .sort((a, b) => nullsLast(a.money.commission, b.money.commission) || byName(a, b))
    .slice(0, limit)
}

/** The server's seller counts for the active account, and whether they are still loading or failed. */
export function useSellerCounts(): { counts: SellerCounts; isLoading: boolean; isError: boolean } {
  const [active] = useActiveAccount()
  const account = accountParam(active)
  const { data, isLoading, isError } = useQuery({
    queryKey: ['sellers', account],
    queryFn: () => api.get<{ sellers: SellerCounts }>(account ? `/api/sellers?account=${encodeURIComponent(account)}` : '/api/sellers'),
  })
  return { counts: data?.sellers ?? {}, isLoading, isError }
}
