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
