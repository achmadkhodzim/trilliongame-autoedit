/** Upload numbers for the Dashboard, from the Upload list (/api/upload, every state). */
import { dayKey, daysIn, inRange, type Range } from './dateRange.ts'

type Platform = 'shopee' | 'tiktok'
interface Post {
  reported_at: number
  reported_by_name: string
  ok?: boolean // false: checked and not fit for the platform, nothing was posted
}
interface Video {
  ready: boolean
  ready_at: number | null
  state: 'ready' | 'shopee' | 'tiktok' | 'both'
  account_name: string | null
  posts: Partial<Record<Platform, Post>>
}

export interface PostCount {
  name: string
  shopee: number
  tiktok: number
}
export interface PostDay {
  day: string
  label: string
  shopee: number
  tiktok: number
}
export interface UploadStats {
  shopee: number // posts reported in the range
  tiktok: number
  markedReady: number // videos marked ready in the range
  notPosted: number // now: ready, on no platform yet
  onePlatform: number // now: ready, on one platform only
  days: PostDay[]
  accounts: PostCount[]
  uploaders: PostCount[]
}

const PLATFORMS: Platform[] = ['shopee', 'tiktok']

function tally(m: Map<string, PostCount>, name: string, p: Platform) {
  const row = m.get(name) ?? { name, shopee: 0, tiktok: 0 }
  row[p] += 1
  m.set(name, row)
}

const mostFirst = (m: Map<string, PostCount>) =>
  [...m.values()].sort((a, b) => b.shopee + b.tiktok - (a.shopee + a.tiktok) || a.name.localeCompare(b.name))

/** `noAccount` groups the videos without an account (pass the UI language's word). */
export function uploadStats(videos: Video[], r: Range, noAccount = 'No account'): UploadStats {
  const days: PostDay[] = daysIn(r).map((d) => ({ day: d.key, label: d.label, shopee: 0, tiktok: 0 }))
  const byDay = new Map(days.map((d) => [d.day, d]))
  const accounts = new Map<string, PostCount>()
  const uploaders = new Map<string, PostCount>()
  const out = { shopee: 0, tiktok: 0, markedReady: 0, notPosted: 0, onePlatform: 0 }
  for (const v of videos) {
    if (inRange(v.ready_at, r)) out.markedReady += 1
    if (v.ready && v.state === 'ready') out.notPosted += 1
    if (v.ready && (v.state === 'shopee' || v.state === 'tiktok')) out.onePlatform += 1
    for (const p of PLATFORMS) {
      const post = v.posts[p]
      if (!post || post.ok === false || !inRange(post.reported_at, r)) continue
      out[p] += 1
      const d = byDay.get(dayKey(new Date(post.reported_at * 1000)))
      if (d) d[p] += 1
      tally(accounts, v.account_name || noAccount, p)
      tally(uploaders, post.reported_by_name, p)
    }
  }
  return { ...out, days, accounts: mostFirst(accounts), uploaders: mostFirst(uploaders) }
}
