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

export const PICK_LIMIT = 50

/** Products matching every typed word, for the product picker: names that start with the first
 *  word come first, then the ones with the most videos. At most PICK_LIMIT rows; `more` counts
 *  the matches left out. */
export function pickProducts(products: ProductChoice[], q: string): { rows: ProductChoice[]; more: number } {
  const first = q.trim().toLowerCase().split(/\s+/)[0] ?? ''
  const starts = (p: ProductChoice) => (first && p.name.toLowerCase().startsWith(first) ? 0 : 1)
  const hits = products
    .filter((p) => matchesSearch([p.name], q))
    .sort((a, b) => starts(a) - starts(b) || b.n - a.n || a.name.localeCompare(b.name))
  return { rows: hits.slice(0, PICK_LIMIT), more: Math.max(0, hits.length - PICK_LIMIT) }
}
