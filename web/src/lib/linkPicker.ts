import type { ProductLink } from './api.ts'
import { defaultLinkSort, sortLinks, type LinkSort } from './links.ts'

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

/** How many of a product's other links show before "Show all". */
export const LINKS_SHOWN = 6

/** A product's links outside `exclude` (the suggestions), in the chosen sort: the first
 *  `LINKS_SHOWN`, or all of them; `total` counts them all. */
export function restLinks(links: ProductLink[], exclude: string[], by: LinkSort, all: boolean): { rows: ProductLink[]; total: number } {
  const rest = sortLinks(links.filter((l) => !exclude.includes(l.id)), by)
  return { rows: all ? rest : rest.slice(0, LINKS_SHOWN), total: rest.length }
}

/** "Use these": the picks that are not this product's (other products', removed links) stay, and
 *  the suggestions fill the rest of `limit` (all of them when there is no limit), suggestions first. */
export function suggestedPicks(picked: string[], suggIds: string[], ownIds: ReadonlySet<string>, limit: number | null): string[] {
  const kept = picked.filter((id) => !ownIds.has(id))
  return [...suggIds.slice(0, suggestedCount(suggIds.length, kept.length, limit)), ...kept]
}

/** How many suggestions "Use these" will tick: those that fit beside the `kept` picks of other products. */
export function suggestedCount(suggested: number, kept: number, limit: number | null): number {
  return limit === null ? suggested : Math.min(suggested, Math.max(0, limit - kept))
}

/** `base`, then the picked links (found in `all`) that it does not hold, in picked order. */
export function pickedFirst(base: ProductLink[], picked: string[], all: ProductLink[]): ProductLink[] {
  const extra = picked
    .filter((id) => !base.some((l) => l.id === id))
    .map((id) => all.find((l) => l.id === id))
    .filter((l): l is ProductLink => !!l)
  return [...base, ...extra]
}
