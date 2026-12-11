import type { ProductLink } from './api.ts'
import type { SortDir } from './productTable.ts'

/** Columns of a product's seller-link table. */
export type LinkCol = 'shop' | 'price' | 'commission' | 'sold_month' | 'creators' | 'sold_total' | 'rating' | 'videos' | 'last_used' | 'added'
export interface LinkSortState { key: LinkCol; dir: SortDir }

export const LINK_COLS: LinkCol[] = ['shop', 'price', 'commission', 'sold_month', 'creators', 'sold_total', 'rating', 'videos', 'last_used', 'added']
/** The slim table's sortable columns; the open arrow is a sixth, unsorted one. */
export const SLIM_COLS: LinkCol[] = ['shop', 'commission', 'sold_month', 'videos', 'last_used']
export const DEFAULT_LINK_SORT: LinkSortState = { key: 'commission', dir: 'desc' }

/** First click: names A-Z, cheapest, fewest creators and fewest videos first (the least
 *  used link is the one to post next), every other number biggest first. */
export function firstLinkDir(key: LinkCol): SortDir {
  return key === 'shop' || key === 'price' || key === 'creators' || key === 'videos' ? 'asc' : 'desc'
}

export function nextLinkSort(cur: LinkSortState, key: LinkCol): LinkSortState {
  return cur.key === key ? { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: firstLinkDir(key) }
}

export function parseLinkSort(s: string | null | undefined): LinkSortState {
  const [key, dir] = (s ?? '').split(':')
  return LINK_COLS.includes(key as LinkCol) && (dir === 'asc' || dir === 'desc') ? { key: key as LinkCol, dir } : DEFAULT_LINK_SORT
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function value(l: ProductLink, key: LinkCol): number | string | null {
  const s = l.stats ?? {}
  switch (key) {
    case 'shop': return ((l.platform === 'shopee' ? l.item_title : l.seller) || '').trim().toLocaleLowerCase() || null // the name column
    case 'price': return num(s.price)
    case 'commission': return s.no_offer ? null : num(s.commission) ?? num(s.commission_pct)
    case 'sold_month': return num(s.sold_month)
    case 'creators': return num(s.creators)
    case 'sold_total': return num(s.sold_total)
    case 'rating': return num(s.rating)
    case 'videos': return l.posts ?? 0
    case 'last_used': return l.last_post ?? null
    case 'added': return l.created
  }
}

/** A sorted copy: active links before inactive ones, then the column; links without the value
 *  go last in both directions; ties keep the newest link first. */
export function sortLinkRows(links: ProductLink[], { key, dir }: LinkSortState): ProductLink[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...links].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1
    const va = value(a, key)
    const vb = value(b, key)
    if (va === null || vb === null) return va === vb ? b.created - a.created : va === null ? 1 : -1
    const c = typeof va === 'string' ? va.localeCompare(vb as string) : va - (vb as number)
    return c * sign || b.created - a.created
  })
}

/** Shopee's small thumbnail of a stored photo URL (".../file/<id>" + "_tn"). */
export function thumbUrl(image: string): string {
  return /\/file\/[A-Za-z0-9_-]+$/.test(image) && !image.endsWith('_tn') ? `${image}_tn` : image
}

/** A Shopee link's page can be opened again (Update data) when its shop and item ids are stored
 *  or its address is a full product address (…-i.<shop>.<item> or /product/<shop>/<item>). */
export function canReadAgain(link: Pick<ProductLink, 'platform' | 'url' | 'item_id' | 'shop_id'>): boolean {
  if (link.platform !== 'shopee') return false
  if (link.item_id && link.shop_id) return true
  const m = /shopee\.co\.id\/(?:(?:product|opaanlp)\/(\d+)\/(\d+)|[^?#]*-i\.(\d+)\.(\d+))(?:[/?#]|$)/.exec(link.url ?? '')
  const item = m && (m[2] ?? m[4])
  return !!item && (!link.item_id || link.item_id === item)
}
