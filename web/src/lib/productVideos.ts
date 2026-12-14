/** The product page's video list: its sort orders and the saved card/table choice. */

export type VideoSortKey = 'posted' | 'created' | 'video_id' | 'duration'
export type VideoSortDir = 'asc' | 'desc'
export type VideoView = 'cards' | 'table'

export const VIDEO_SORTS: VideoSortKey[] = ['posted', 'created', 'video_id', 'duration']
export const VIDEO_VIEW_KEY = 'product-videos-view'

interface Sortable {
  posted: number | null // when it was last reported on any platform
  created: number
  video_id: string | null
  duration: number | null
}

const text = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Sorted copy; blanks (never posted, no id, no length) always go last, ties keep the order given. */
export function sortVideos<T extends Sortable>(rows: T[], key: VideoSortKey, dir: VideoSortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1
  return rows
    .map((row, i) => ({ row, i, v: row[key] }))
    .sort((a, b) => {
      if (a.v == null || b.v == null) return a.v == null && b.v == null ? a.i - b.i : a.v == null ? 1 : -1
      const c = typeof a.v === 'string' ? text.compare(a.v, String(b.v)) : a.v - (b.v as number)
      return c * sign || a.i - b.i
    })
    .map((x) => x.row)
}

export function readVideoView(raw: string | null): VideoView {
  return raw === 'table' ? 'table' : 'cards'
}
