/** List search: same word rule as the server's `q` (every word in any field, case-insensitive). */
import { jobTitle, type UploadVideo } from './api.ts'
import { inRange, type Range } from './dateRange.ts'

export function matchesSearch(fields: (string | null | undefined)[], q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = fields.map((f) => (f ?? '').toLowerCase())
  return words.every((w) => hay.some((f) => f.includes(w)))
}

export function filterUploads(videos: UploadVideo[], q: string, range: Range | null): UploadVideo[] {
  return videos.filter(
    (v) =>
      (!range || inRange(v.ready_at, range)) &&
      matchesSearch([jobTitle(v), v.video_id, v.product_name, v.cover?.title, v.account_name], q),
  )
}
