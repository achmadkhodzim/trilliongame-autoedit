import type { ProductLink } from './api.ts'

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

export type LinkSort = 'fewest' | 'most' | 'last_used' | 'newest'

export const LINK_SORTS: { value: LinkSort; label: string }[] = [
  { value: 'fewest', label: 'Fewest videos' },
  { value: 'most', label: 'Most videos' },
  { value: 'last_used', label: 'Last used' },
  { value: 'newest', label: 'Newest' },
]

/** A sorted copy of the links; every sort breaks ties by newest first. */
export function sortLinks(links: ProductLink[], by: LinkSort): ProductLink[] {
  const posts = (l: ProductLink) => l.posts ?? 0
  const last = (l: ProductLink) => l.last_post ?? -Infinity // never used goes last
  const key: Record<LinkSort, (a: ProductLink, b: ProductLink) => number> = {
    fewest: (a, b) => posts(a) - posts(b),
    most: (a, b) => posts(b) - posts(a),
    last_used: (a, b) => (last(a) === last(b) ? 0 : last(b) > last(a) ? 1 : -1),
    newest: () => 0,
  }
  return [...links].sort((a, b) => key[by](a, b) || b.created - a.created)
}

/** Links a report carries that the panel does not show (moved to another product or deleted),
 *  in picked order, with the url when some product still has the link. */
export function missingPicked(picked: string[], shown: string[], all: Pick<ProductLink, 'id' | 'url'>[]): { id: string; url: string | null }[] {
  return picked.filter((id) => !shown.includes(id)).map((id) => ({ id, url: all.find((l) => l.id === id)?.url ?? null }))
}

/** "3 videos", "1 video", "No videos yet" */
export function videoCount(n: number | undefined): string {
  return !n ? 'No videos yet' : `${n} video${n === 1 ? '' : 's'}`
}
