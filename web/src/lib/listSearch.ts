/** List search: same word rule as the server's `q` (every word in any field, case-insensitive). */
import { jobTitle, type UploadVideo } from './api.ts'
import { inRange, type Range } from './dateRange.ts'

export function matchesSearch(fields: (string | null | undefined)[], q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = fields.map((f) => (f ?? '').toLowerCase())
  return words.every((w) => hay.some((f) => f.includes(w)))
}

/** `product`: a product id, or 'all'. */
export function filterUploads(videos: UploadVideo[], q: string, range: Range | null, product = 'all'): UploadVideo[] {
  return videos.filter(
    (v) =>
      (product === 'all' || v.product_id === product) &&
      (!range || inRange(v.ready_at, range)) &&
      matchesSearch([jobTitle(v), v.video_id, v.product_name, v.cover?.title, v.account_name], q),
  )
}

export type ProductChoice = { id: string; name: string; n: number }

/** The products in the list, for the product filter: by name, with how many videos each has. */
export function uploadProducts(videos: UploadVideo[]): ProductChoice[] {
  const by = new Map<string, ProductChoice>()
  for (const v of videos) {
    if (!v.product_id) continue
    const p = by.get(v.product_id) ?? { id: v.product_id, name: v.product_name || v.product_id, n: 0 }
    p.n++
    by.set(v.product_id, p)
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name))
}
