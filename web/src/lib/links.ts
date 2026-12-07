import type { ProductLink } from './api.ts'
import { msgs, type Messages } from './i18n.ts'

const SHORT_HOSTS = ['shp.ee', 'shope.ee']

/** Which shop a pasted link belongs to; the same host rule as the server (afstore.platform_of). */
export function linkPlatform(url: string): 'shopee' | 'tiktok' | null {
  let host: string
  try {
    host = new URL(url.trim()).hostname.toLowerCase()
  } catch {
    return null
  }
  if (host.includes('shopee.') || SHORT_HOSTS.some((h) => host.endsWith(h))) return 'shopee'
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return 'tiktok'
  return null
}

export function splitLinks(links: ProductLink[]): { shopee: ProductLink[]; tiktok: ProductLink[] } {
  return { shopee: links.filter((l) => l.platform === 'shopee'), tiktok: links.filter((l) => l.platform === 'tiktok') }
}

export type LinkSort = 'fewest' | 'most' | 'last_used' | 'newest' | 'commission' | 'sold_month'

const SORTS: LinkSort[] = ['fewest', 'most', 'last_used', 'newest', 'commission', 'sold_month']

/** The sort options with their labels in a language (pass `t` from useT() in components). */
export function linkSorts(t: Messages = msgs()): { value: LinkSort; label: string }[] {
  return SORTS.map((value) => ({ value, label: t.products.sort[value] }))
}

/** @deprecated use linkSorts(t); the labels follow the current language when read. */
export const LINK_SORTS: { readonly value: LinkSort; readonly label: string }[] = SORTS.map((value) => ({
  value,
  get label() {
    return msgs().products.sort[value]
  },
}))

/** A sorted copy of the links; every sort breaks ties by newest first. */
export function sortLinks(links: ProductLink[], by: LinkSort): ProductLink[] {
  const posts = (l: ProductLink) => l.posts ?? 0
  const last = (l: ProductLink) => l.last_post ?? -Infinity // never used goes last
  const stat = (l: ProductLink, k: 'commission' | 'sold_month') => l.stats?.[k] ?? -Infinity // no numbers goes last
  const commission = (l: ProductLink) => (l.stats?.no_offer ? -Infinity : stat(l, 'commission')) // no offer: none
  const key: Record<LinkSort, (a: ProductLink, b: ProductLink) => number> = {
    fewest: (a, b) => posts(a) - posts(b),
    most: (a, b) => posts(b) - posts(a),
    last_used: (a, b) => (last(a) === last(b) ? 0 : last(b) > last(a) ? 1 : -1),
    newest: () => 0,
    commission: (a, b) => (commission(a) === commission(b) ? 0 : commission(b) > commission(a) ? 1 : -1),
    sold_month: (a, b) => stat(b, 'sold_month') - stat(a, 'sold_month'),
  }
  return [...links].sort((a, b) => key[by](a, b) || b.created - a.created)
}

/** Links a report carries that the panel does not show (moved to another product or deleted),
 *  in picked order, with the url when some product still has the link. */
export function missingPicked(picked: string[], shown: string[], all: Pick<ProductLink, 'id' | 'url'>[]): { id: string; url: string | null }[] {
  return picked.filter((id) => !shown.includes(id)).map((id) => ({ id, url: all.find((l) => l.id === id)?.url ?? null }))
}

/** "3 videos", "1 video", "No videos yet", in the language of `t` (the current one by default). */
export function videoCount(n: number | undefined, t: Messages = msgs()): string {
  return !n ? t.products.noVideos : t.products.videoCount(n)
}

/** "Akun UTAMA 2 · Akun B 1": which accounts posted with the link, most first. */
export function accountUseText(link: Pick<ProductLink, 'by_account'>): string {
  return (link.by_account ?? []).map((a) => `${a.name || '?'} ${a.n}`).join(' · ')
}

/** Other videos of this account already posted with the link: this video's own report
 *  (when it carries the link) does not count. */
export function sameAccountUses(link: Pick<ProductLink, 'by_account'>, accountId: string | null, carriedHere: boolean): number {
  if (!accountId) return 0
  const n = link.by_account?.find((a) => a.account_id === accountId)?.n ?? 0
  return Math.max(0, n - (carriedHere ? 1 : 0))
}
