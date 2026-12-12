import { msgs } from './i18n.ts'
import { errorText } from './serverText.ts'

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'canceled' | 'needs_product'

export interface Job {
  id: string
  video: string
  video_name: string
  product_id: string | null
  product_name: string | null
  candidates: string[] | null
  template: string
  status: JobStatus
  step: string | null
  progress: number
  from_step: string | null
  error: string | null
  output: string | null
  thumbnails: string[] | null
  chosen_thumb: number | null
  match_info: {
    decided_by?: string
    guesses?: string[]
    text?: { product?: string | null; confidence?: string | null }
    vision?: { product?: string | null; confidence?: string | null }
    claude?: { product?: string | null; confidence?: string | null } | null
    confirmed?: boolean
    guess?: { name?: string; brand?: string; search?: string }
  } | null
  product_seen?: boolean
  created: number
  updated: number
  started: number | null
  stats?: JobStats | null
  finished: number | null
  ready?: number | null // marked ready to upload
  file_name?: string | null // no longer used: old download names were cleared
  video_id?: string | null // V0042: the video's own id, never reused
  download_name?: string // job detail only: the Download's file name, e.g. ridervest_V0042.mp4
  account_id?: string | null
  account_name?: string | null
  upload_state?: 'ready' | 'shopee' | 'tiktok' | 'both'
  has_output: boolean
  has_video?: boolean // the take file is still there (a redo needs it)
  n_thumbs: number
  cover?: { title: string; tagline: string | null; source: 'transcript' | 'generated' | 'none'; needs_review: boolean; edited: boolean } | null
  review?: CutReview | null
  details?: {
    probe?: { duration: number; size: string; fps: number }
    trim?: { duration_in: number; duration_kept: number; removed: number; n_silences_cut: number; n_fillers_cut: number }
    hook?: { hook: { start: number; end: number; text: string; score: number; reason?: string } | null; note?: string }
    edl?: { segments: number; duration: number; zoomed: number; hook: boolean }
    render?: { size_mb: number; duration: number; seconds: number }
    transcript?: string
  }
}

export interface JobStats {
  duration_in: number | null
  duration_out: number | null
  removed: number | null
  size_mb: number | null
  hook: boolean
  zooms: number | null
  review_fixes: number | null
}

/** Jobs are titled by their source file name (without extension). */
export function jobTitle(j: Pick<Job, 'video_name'>): string {
  return j.video_name.replace(/\.[^.]+$/, '')
}

export interface ReviewItem { kind: string; action?: string; text: string | null; reason: string | null; sec?: number }
export interface CutReview {
  status: 'ok' | 'skipped' | 'disabled'
  note: string | null
  removed_sec: number
  added_sec: number
  kept_before: number
  kept_after: number
  applied: ReviewItem[]
  unfixed: ReviewItem[]
  rejected: ReviewItem[]
}

export interface StepTime { step: string; status: 'done' | 'skipped' | 'running' | 'failed' | 'stopped'; sec: number | null; notes?: string[] }
export interface Timeline { steps: StepTime[]; log: string; truncated: boolean }

export interface InputVideo {
  name: string
  account_id: string | null
  account_name: string | null
  size_mb: number
  modified: number // file time (a take copied off a phone keeps its old one)
  arrived: number // when the backend first saw the file in input/
  skipped: boolean // taken off the to-edit queue without an edit
  jobs: number
}

export interface Account {
  id: string // A0001
  name: string
  folder: string // never changes after creation
  studio: string
  shopee_username: string
  tiktok_username: string
  active: boolean
  created: number
}

export interface Product {
  id: string
  name: string
  title?: string
  cover_title?: string | null
  file_name?: string | null // typed download-name stem; empty = from the name
  file_stem?: string | null // the stem downloads use now
  url?: string
  note?: string | null
  has_photo: boolean
  incomplete?: boolean
  n_done?: number
  created?: number // unix seconds
  updated?: number
  links?: ProductLink[]
}

/** Shopee research numbers saved per item (all optional; rupiah are whole rupiah). */
export interface LinkStats {
  price?: number
  sold_total?: number
  sold_month?: number
  revenue_month?: number
  likes?: number
  location?: string
  listed_at?: number // Shopee ctime, unix seconds
  rating?: number
  is_ad?: boolean
  creators?: number
  commission?: number // Rp per sale
  commission_pct?: number // 17 or 9.5
  no_offer?: boolean
}

export interface ProductLink {
  id: string // L0001
  product_id: string
  platform: 'shopee' | 'tiktok'
  url: string
  seller: string | null
  item_id: string | null
  shop_id: string | null
  active: boolean
  created: number
  posts?: number // platform posts carrying the link (GET /api/products only)
  videos?: number // distinct videos carrying the link
  last_post?: number | null // when it was last reported
  by_account?: AccountUse[] // posted videos per account, most first (GET /api/products only)
  stats?: LinkStats | null // Shopee research numbers (GET /api/products only)
  stats_at?: number | null // when they were read, unix seconds
  image?: string | null // the Shopee item's own photo (Chrome helper), when known
  item_title?: string | null // the Shopee item's own listing title (Chrome helper), when known
}

/** An open task as the research page shows it on its link. */
export interface TaskBrief { id: string; target: number; progress: number; account_id: string | null; account_name: string | null; note: string }

/** One seller link on the Riset produk page (GET /api/research/links, owner only). */
export interface ResearchLink {
  id: string
  product_id: string
  product_name: string | null
  platform: 'shopee' | 'tiktok'
  url: string
  seller: string | null
  item_id: string | null
  shop_id: string | null
  active: boolean
  created: number
  image: string | null
  item_title: string | null
  stats: LinkStats | null
  stats_at: number | null
  prev_sold_month: number | null // sold a month at the reading of an earlier day
  prev_at: number | null
  videos: number
  posts: number
  last_post: number | null
  task: TaskBrief | null
}

/** A video target on a seller link (GET /api/tasks). */
export interface LinkTask {
  id: string
  link_id: string
  account_id: string | null // null: every account
  account_name: string | null
  target: number
  note: string
  created: number
  progress: number
  done: boolean
  closed_at: number | null
  title: string | null // listing title and product name when the task was made
  product_name: string | null
  link: { url: string; platform: 'shopee' | 'tiktok'; active: boolean; seller: string | null; item_title: string | null; image: string | null } | null // null: link removed
  product: { id: string; name: string | null } | null
}

export interface ProductImport { url: string; state: 'waiting' | 'adding' | 'added' | 'failed'; id: string | null; name: string | null; incomplete: boolean; error: string | null; queued: number }

export interface TitleSuggestion { id: string; state: 'waiting' | 'working' | 'ready' | 'failed'; title: string | null; options: string[]; error: string | null; queued: number }

export interface ShopeeHelper {
  connected: boolean
  state: 'idle' | 'working' | 'paused' | 'needs_check' | 'app_offline' | null
  message: string | null
  seen: number | null
  left: number
  missing_shop: number
  gave_up: number
  recent: { item_id: string; name: string | null; ok: boolean; error: string | null; at: number }[]
  ext_dir: string
  offers?: OfferProgress // the dashboard's "Update data" run: offer pages
  pages?: { total: number; left: number } // and product pages
}

/** Offer pages asked from Products, by state: waiting for the helper, sent to it, then read. */
export interface OfferProgress { total: number; waiting: number; sent: number; done: number; no_offer: number; failed: number; stopped: number }

export type Dict = { [k: string]: any } // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Template { name: string; overlay: Dict; builtin: boolean; customized?: boolean }
export interface FileItem { name: string; size_mb: number }

export interface Settings {
  paths: Record<string, string>
  models: { llm: string; whisper: string; detector: string; similarity: string }
  engine_overrides: Dict
  ollama: { url: string; ok: boolean; models: string[] }
  gpu: string | null
  lan_ips: string[]
  telegram: { enabled: boolean; chat_id: string; has_token: boolean }
  link_limits: { shopee: number | null; tiktok: number | null }
  parallel_jobs: number
  max_parallel: number
}

export type Role = 'owner' | 'admin' | 'uploader' | 'talent'

export interface Member {
  id: number
  username: string
  display_name: string | null
  role: Role
  active: boolean
  created: number
  language?: 'en' | 'id' | null // the dashboard language they picked; null: not picked yet
  account_ids?: string[] // accounts they hold (GET /api/users)
}
export type AccountBrief = Pick<Account, 'id' | 'name' | 'folder' | 'active'>
export interface Me extends Member {
  has_api_key: boolean
  accounts: AccountBrief[] // accounts they hold (owner: all)
  active_account: string | null // the account the pages are narrowed to; null: all of theirs
  sees_no_account: boolean // may see videos without an account (owner, or an admin holding at least one account)
}

/** A 401 means the session ended: go to the login page and come back here afterwards. */
function toLogin() {
  const { pathname, search } = window.location
  if (pathname === '/login') return
  window.location.replace(`/login?next=${encodeURIComponent(pathname + search)}`)
}

/** A failed API call. `message` is in the reader's language when the server sent a `code`. */
export class ApiError extends Error {
  status: number
  code?: string
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!r.ok) {
    if (r.status === 401 && url !== '/api/login') toLogin()
    let msg = `${r.status} ${r.statusText}`
    let code: string | undefined
    try {
      const j = await r.json()
      if (j.detail) msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail)
      if (typeof j.code === 'string') {
        code = j.code
        msg = errorText(j.code, j.params, msg)
      }
    } catch { /* not json */ }
    throw new ApiError(msg, r.status, code)
  }
  const ct = r.headers.get('content-type') || ''
  return (ct.includes('json') ? r.json() : r.text()) as Promise<T>
}

export const api = {
  get: <T>(u: string) => req<T>('GET', u),
  post: <T>(u: string, b?: unknown) => req<T>('POST', u, b ?? {}),
  put: <T>(u: string, b: unknown) => req<T>('PUT', u, b),
  patch: <T>(u: string, b: unknown) => req<T>('PATCH', u, b),
  del: <T>(u: string) => req<T>('DELETE', u),
}

/** Multipart upload with progress (fetch has no upload progress). */
export function upload(url: string, files: File[], field: string, onProgress?: (p: number) => void, extra?: Record<string, string>): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const fd = new FormData()
    for (const [k, v] of Object.entries(extra ?? {})) fd.append(k, v)
    files.forEach((f) => fd.append(field, f))
    const x = new XMLHttpRequest()
    x.open('POST', url)
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) resolve(JSON.parse(x.responseText))
      else {
        if (x.status === 401) toLogin()
        let m = `${x.status}`
        let code: string | undefined
        try {
          const j = JSON.parse(x.responseText)
          m = j.detail ?? m
          if (typeof j.code === 'string') {
            code = j.code
            m = errorText(j.code, j.params, m)
          }
        } catch { /* */ }
        reject(new ApiError(m, x.status, code))
      }
    }
    x.onerror = () => reject(new Error(msgs().common.networkError))
    x.send(fd)
  })
}

export const STEPS = ['probe', 'transcribe', 'retakes', 'trim', 'detect', 'hook', 'edl', 'review', 'captions', 'render', 'thumbnails', 'cover']
export { stepLabel, timeAgo } from './i18n.ts'

export function fmtSec(s?: number | null): string {
  if (s == null) return '–'
  const m = Math.floor(s / 60)
  const r = Math.round(s % 60)
  return m ? `${m}:${String(r).padStart(2, '0')}` : `${r}s`
}

/** How many posted videos of one account carry a seller link. */
export interface AccountUse {
  account_id: string | null
  name: string
  n: number
}
export interface PostReport {
  video_url: string
  link_ids: string[]
  account_id: string | null // the account it was posted from, kept if the video's account changes
  account_name: string | null
  reported_by: string
  reported_by_name: string
  reported_at: number
  updated_by: string | null
  updated_at: number | null
  ok: boolean // false: the uploader checked it and it is not fit to post on TikTok (no link, no seller links)
  reason: string | null // why not, when ok is false
}
export type Platform = 'shopee' | 'tiktok'
export const PLATFORM_NAMES: Record<Platform, string> = { shopee: 'Shopee', tiktok: 'TikTok' }
/** A posted video that carries a seller link (GET /api/links/{id}/videos), newest report first. */
export interface LinkVideo {
  job_id: string
  platform: Platform
  video_url: string
  account_id: string | null
  account_name: string | null
  reported_at: number
  reported_by_name: string
  product_id: string | null // the video's own product: another product's when it borrowed the link
  product_name: string | null
  video_name: string | null
  video_id: string | null
  n_thumbs: number
  chosen_thumb: number | null
  updated: number
}
export interface UploadVideo {
  id: string // the job id
  video_id: string | null
  product_id: string | null
  product_name: string | null
  account_id: string | null
  account_name: string | null
  state: 'ready' | 'shopee' | 'tiktok' | 'both'
  status: JobStatus // the edit's own status: Download waits for 'done'
  download_name: string
  ready: boolean
  has_cover: boolean
  downloads: { count: number; last_by: string | null; last_at: number | null }
  posts: Partial<Record<Platform, PostReport>>
  video_name: string // the take's file name
  n_thumbs: number
  chosen_thumb: number | null
  updated: number
  created: number
  ready_at: number | null // when it was marked ready to upload
  cover: { title: string | null; tagline: string | null } | null // the text on the cover
  stats: JobStats | null
  social: SocialInfo
}
export type SocialPlatform = 'tiktok' | 'shopee'
export interface SocialCaption {
  body: string
  hashtags: string[]
  text: string
  source: 'ai' | 'template'
}
export interface SocialInfo {
  platforms: Partial<Record<SocialPlatform, SocialCaption>>
  model: string | null
  mode: string | null
  pending: boolean
}
export interface UploadList {
  limits: Record<Platform, number | null>
  accounts: Account[]
  videos: UploadVideo[]
}
