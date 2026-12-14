import type { Job, Platform, PostReport } from './api.ts'

// Where a video is in its life: being edited, waiting for review, ready to post, or posted.
// Jobs that failed, were canceled or need a product have no stage (null) and only count in "all".
export type VideoStage = 'editing' | 'review' | 'ready' | 'posted'
export type StageTab = VideoStage | 'all'

export const STAGE_TABS: StageTab[] = ['editing', 'review', 'ready', 'posted', 'all']

type StageInput = Pick<Job, 'status' | 'ready' | 'upload_state'>

export function videoStage(j: StageInput): VideoStage | null {
  if (j.status === 'queued' || j.status === 'running') return 'editing'
  if (j.status !== 'done') return null
  if (j.upload_state && j.upload_state !== 'ready') return 'posted'
  if (j.ready != null) return 'ready'
  return 'review'
}

export function stageCounts(jobs: StageInput[]): Record<StageTab, number> {
  const c: Record<StageTab, number> = { editing: 0, review: 0, ready: 0, posted: 0, all: jobs.length }
  for (const j of jobs) {
    const s = videoStage(j)
    if (s) c[s] += 1
  }
  return c
}

export function inStage<T extends StageInput>(jobs: T[], tab: StageTab): T[] {
  if (tab === 'all') return jobs
  return jobs.filter((j) => videoStage(j) === tab)
}

export function postStats(jobs: StageInput[]): { videos: number; shopee: number; tiktok: number; toPost: number } {
  let videos = 0
  let shopee = 0
  let tiktok = 0
  let toPost = 0
  for (const j of jobs) {
    const done = j.status === 'done'
    if (done) videos += 1
    if (done && (j.upload_state === 'shopee' || j.upload_state === 'both')) shopee += 1
    if (done && (j.upload_state === 'tiktok' || j.upload_state === 'both')) tiktok += 1
    if (videoStage(j) === 'ready') toPost += 1
  }
  return { videos, shopee, tiktok, toPost }
}

/** A video's post links to open, Shopee first; "not OK" TikTok reports and blank links have none. */
export function postedVideos(posts: Partial<Record<Platform, Pick<PostReport, 'video_url' | 'ok'>>> | undefined): { platform: Platform; url: string }[] {
  const out: { platform: Platform; url: string }[] = []
  for (const platform of ['shopee', 'tiktok'] as const) {
    const r = posts?.[platform]
    if (r && r.ok !== false && r.video_url?.trim()) out.push({ platform, url: r.video_url.trim() })
  }
  return out
}
