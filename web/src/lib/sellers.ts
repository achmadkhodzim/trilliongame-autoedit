import { useQuery } from '@tanstack/react-query'
import { accountParam, useActiveAccount } from './activeAccount.ts'
import { api, type Product, type ProductLink } from './api.ts'
import { isOfficial, sellerKey } from './linkPicker.ts'

type Use = { videos: number; last_post: number | null }
/** The server's posted-video counts per seller key (distinct videos, inactive links included). */
export type SellerCounts = Record<string, Use & { products: Record<string, Use> }>

export interface SellerProduct { product: Product; links: ProductLink[]; activeLinks: number; videos: number; lastPost: number | null }
export interface SellerRow {
  key: string
  name: string
  location: string | null
  products: SellerProduct[]
  links: number // active links
  videos: number
  lastPost: number | null
  official: boolean
  hasUnused: boolean // an active link no video has used
}

export type SellerSort = 'videos' | 'links' | 'products' | 'last_used' | 'name'
export type SellerChip = 'official' | 'unused'
export const SELLERS_SHOWN = 20
export const PRODUCTS_SHOWN = 10

/** One row per seller (shop), each with its products and links; videos come from the server counts. */
export function sellerRows(products: Product[], counts: SellerCounts): SellerRow[] {
  const rows = new Map<string, SellerRow & { shop: string | null }>()
  for (const p of products) {
    for (const l of p.links ?? []) {
      const key = sellerKey(l)
      let r = rows.get(key)
      if (!r) {
        const c = counts[key]
        rows.set(key, (r = { key, name: '', location: null, products: [], links: 0, videos: c?.videos ?? 0, lastPost: c?.last_post ?? null, official: false, hasUnused: false, shop: null }))
      }
      if (!r.name && l.seller?.trim()) r.name = l.seller.trim()
      if (!r.shop && l.shop_id) r.shop = l.shop_id
      if (!r.location && l.stats?.location) r.location = l.stats.location
      let sp = r.products.find((x) => x.product.id === p.id)
      if (!sp) {
        const pc = counts[key]?.products?.[p.id]
        r.products.push((sp = { product: p, links: [], activeLinks: 0, videos: pc?.videos ?? 0, lastPost: pc?.last_post ?? null }))
      }
      sp.links.push(l)
      if (l.active) {
        sp.activeLinks += 1
        r.links += 1
        if ((l.posts ?? 0) === 0) r.hasUnused = true
      }
    }
  }
  return [...rows.values()].map(({ shop, ...r }) => {
    const name = r.name || shop || r.key.replace(/^[^:]*:(name:)?/, '')
    return { ...r, name, official: isOfficial(name) }
  })
}

/** Rows whose name contains the query and that pass every chip; order kept. */
export function filterSellers(rows: SellerRow[], query: string, chips: SellerChip[]): SellerRow[] {
  const q = query.trim().toLowerCase()
  return rows.filter((r) => (!q || r.name.toLowerCase().includes(q)) && chips.every((c) => (c === 'official' ? r.official : r.hasUnused)))
}

/** Numbers biggest first, names A to Z; ties by name. */
export function sortSellers(rows: SellerRow[], by: SellerSort): SellerRow[] {
  const byName = (a: SellerRow, b: SellerRow) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' })
  const num: Record<Exclude<SellerSort, 'name'>, (r: SellerRow) => number> = {
    videos: (r) => r.videos,
    links: (r) => r.links,
    products: (r) => r.products.length,
    last_used: (r) => r.lastPost ?? 0,
  }
  return [...rows].sort((a, b) => (by === 'name' ? 0 : num[by](b) - num[by](a)) || byName(a, b))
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
