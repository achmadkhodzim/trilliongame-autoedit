import type { ProductLink } from './api.ts'
import { defaultLinkSort, sortLinks } from './links.ts'

/** A seller whose name says it is the brand's own shop. */
export function isOfficial(seller: string | null | undefined): boolean {
  return /official/i.test(seller ?? '')
}

/** One seller, the same key as the server's: shop id, else the lowercased name, else none. */
export function sellerKey(l: Pick<ProductLink, 'platform' | 'shop_id' | 'seller'>): string {
  if (l.shop_id) return `${l.platform}:${l.shop_id}`
  const name = (l.seller ?? '').trim().toLowerCase()
  return name ? `${l.platform}:name:${name}` : `${l.platform}:none`
}

export const SUGGEST_FALLBACK = 3

/** The links a report opens with: active links of the platform in the default order, first `limit`. */
export function suggested(links: ProductLink[], platform: 'shopee' | 'tiktok', limit: number | null): ProductLink[] {
  const mine = links.filter((l) => l.platform === platform && l.active)
  return sortLinks(mine, defaultLinkSort(platform)).slice(0, limit ?? SUGGEST_FALLBACK)
}

export type PickChip = 'official' | 'never' | 'commission10'

/** Links whose title, seller or item id contains the query and that pass every chip; order kept. */
export function matchLinks(links: ProductLink[], query: string, chips: PickChip[]): ProductLink[] {
  const q = query.trim().toLowerCase()
  const test: Record<PickChip, (l: ProductLink) => boolean> = {
    official: (l) => isOfficial(l.seller),
    never: (l) => (l.posts ?? 0) === 0,
    commission10: (l) => (l.stats?.commission_pct ?? 0) >= 10,
  }
  return links.filter(
    (l) =>
      (!q || [l.item_title, l.seller, l.item_id].some((v) => (v ?? '').toLowerCase().includes(q))) &&
      chips.every((c) => test[c](l)),
  )
}

/** Links grouped by seller, groups in the order their first link appears. */
export function groupBySeller(links: ProductLink[]): { key: string; seller: string; links: ProductLink[] }[] {
  const groups = new Map<string, { key: string; seller: string; links: ProductLink[] }>()
  for (const l of links) {
    const key = sellerKey(l)
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { key, seller: '', links: [] }))
    if (!g.seller && l.seller) g.seller = l.seller
    g.links.push(l)
  }
  return [...groups.values()]
}

/** "Use these": the suggestions first, then the picks that are not this product's (other products',
 *  removed links), the whole list cut at `limit`. */
export function useSuggestedPicks(picked: string[], suggIds: string[], ownIds: ReadonlySet<string>, limit: number | null): string[] {
  const all = [...suggIds, ...picked.filter((id) => !ownIds.has(id))]
  return limit === null ? all : all.slice(0, limit)
}

/** `base`, then the picked links (found in `all`) that it does not hold, in picked order. */
export function pickedFirst(base: ProductLink[], picked: string[], all: ProductLink[]): ProductLink[] {
  const extra = picked
    .filter((id) => !base.some((l) => l.id === id))
    .map((id) => all.find((l) => l.id === id))
    .filter((l): l is ProductLink => !!l)
  return [...base, ...extra]
}
