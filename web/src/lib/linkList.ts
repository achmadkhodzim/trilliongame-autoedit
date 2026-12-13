/** Rules for the product link list: which view, the newest videos of a link, and the filter chips. */
import type { LinkVideo, ProductLink } from './api.ts'

export type LinkView = 'cards' | 'table'
export type LinkFilterChip = 'all' | 'shopee' | 'tiktok' | 'never'

export const VIDEOS_INLINE = 8
const VIEW_KEY = 'products.linkView'

/** The view the user last chose; 'cards' when nothing is saved or storage can't be read. */
export function savedLinkView(): LinkView {
  try {
    if (typeof localStorage === 'undefined') return 'cards'
    return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards'
  } catch {
    return 'cards'
  }
}

/** Remember the chosen view; silently does nothing when storage is unavailable. */
export function saveLinkView(v: LinkView): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(VIEW_KEY, v)
  } catch {
    // storage full or blocked: the view just isn't remembered
  }
}

/** Phones always show cards; the table needs width. */
export function effectiveLinkView(saved: LinkView, isPhone: boolean): LinkView {
  return isPhone ? 'cards' : saved
}

/** One entry per job (the server sends newest first), the first VIDEOS_INLINE of them, and the distinct count. */
export function newestVideos(videos: LinkVideo[]): { shown: LinkVideo[]; total: number } {
  const seen = new Set<string>()
  const unique: LinkVideo[] = []
  for (const v of videos) {
    if (seen.has(v.job_id)) continue
    seen.add(v.job_id)
    unique.push(v)
  }
  return { shown: unique.slice(0, VIDEOS_INLINE), total: unique.length }
}

/** The distinct job ids behind a link's videos. */
export function jobsOfLink(videos: LinkVideo[]): Set<string> {
  return new Set(videos.map((v) => v.job_id))
}

/** Which of the product's links each video was posted with, keyed by job id. `videos[i]` is
 *  links[i]'s posted videos (undefined while loading); a link is listed once per job. */
export function linksByJob(links: ProductLink[], videos: (LinkVideo[] | undefined)[]): Map<string, ProductLink[]> {
  const out = new Map<string, ProductLink[]>()
  links.forEach((link, i) => {
    for (const job of jobsOfLink(videos[i] ?? [])) {
      const have = out.get(job)
      if (!have) out.set(job, [link])
      else if (!have.includes(link)) have.push(link)
    }
  })
  return out
}

export function filterLinkList(links: ProductLink[], chip: LinkFilterChip): ProductLink[] {
  if (chip === 'all') return links
  if (chip === 'never') return links.filter((l) => l.active && (l.posts ?? 0) === 0)
  return links.filter((l) => l.platform === chip)
}
