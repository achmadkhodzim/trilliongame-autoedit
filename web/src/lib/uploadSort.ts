/** Sorting the Upload list. Missing values (not posted, no product, no video id) always go last;
 * ties keep the server's order (newest edit first). */
import { getLang, msgs, type Lang } from './i18n.ts'

export type SortKey = 'posted' | 'ready' | 'state' | 'product' | 'file' | 'video_id'
export type SortDir = 'asc' | 'desc'

type State = 'ready' | 'shopee' | 'tiktok' | 'both'
interface Sortable {
  ready_at: number | null
  state: State
  product_name: string | null
  video_name: string
  video_id: string | null
  posts: { shopee?: { reported_at: number }; tiktok?: { reported_at: number } }
}

export const SORT_KEYS: SortKey[] = ['posted', 'ready', 'state', 'product', 'file', 'video_id']

export function isSortKey(k: unknown): k is SortKey {
  return SORT_KEYS.includes(k as SortKey)
}

/** A sort column's long name ("Posted date") in the UI language. */
export function sortLabel(key: SortKey, lang: Lang = getLang()): string {
  return msgs(lang).upload.sortLabel[key]
}

const STATE_ORDER: Record<State, number> = { ready: 0, shopee: 1, tiktok: 2, both: 3 }
const text = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** When the video was last reported on any platform. */
export function postedAt(v: Pick<Sortable, 'posts'>): number | null {
  const times = [v.posts.shopee?.reported_at, v.posts.tiktok?.reported_at].filter((t): t is number => t != null)
  return times.length ? Math.max(...times) : null
}

function valueOf(v: Sortable, key: SortKey): number | string | null {
  switch (key) {
    case 'posted': return postedAt(v)
    case 'ready': return v.ready_at
    case 'state': return STATE_ORDER[v.state]
    case 'product': return v.product_name || null
    case 'file': return v.video_name
    case 'video_id': return v.video_id || null
  }
}

/** Dates start newest first; names, ids and the status start from the top of the alphabet / not posted. */
export function firstDir(key: SortKey): SortDir {
  return key === 'posted' || key === 'ready' ? 'desc' : 'asc'
}

export function sortUploads<T extends Sortable>(rows: T[], key: SortKey, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1
  return rows
    .map((row, i) => ({ row, i, val: valueOf(row, key) }))
    .sort((a, b) => {
      if (a.val == null || b.val == null) return a.val == null && b.val == null ? a.i - b.i : a.val == null ? 1 : -1
      const c = typeof a.val === 'number' && typeof b.val === 'number' ? a.val - b.val : text.compare(String(a.val), String(b.val))
      return c ? c * sign : a.i - b.i
    })
    .map((x) => x.row)
}
