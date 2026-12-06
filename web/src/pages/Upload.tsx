import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, CheckCheck, ExternalLink, UploadCloud } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Empty, jobThumbUrl, Page, PageHeader, Thumb } from '@/components/common'
import { DownloadButton, NeedsAccount } from '@/components/DownloadButton'
import { PLATFORM_NAMES, ReportPanel } from '@/components/upload/ReportPanel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, fmtSec, jobTitle, type Platform, type PostReport, type UploadList, type UploadVideo } from '@/lib/api'
import { cn } from '@/lib/utils'

const STATES = [
  { value: 'all', label: 'All' },
  { value: 'ready', label: 'Not posted yet' },
  { value: 'shopee', label: 'Shopee only' },
  { value: 'tiktok', label: 'TikTok only' },
  { value: 'both', label: 'Posted on both' },
]
const STATE_LABEL: Record<UploadVideo['state'], string> = { ready: 'Not posted yet', shopee: 'Shopee only', tiktok: 'TikTok only', both: 'Posted on both' }
const STATE_STYLE: Record<UploadVideo['state'], string> = {
  ready: 'bg-secondary text-muted-foreground',
  shopee: 'bg-shopee/15 text-shopee',
  tiktok: 'bg-tiktok/15 text-tiktok',
  both: 'bg-ok/15 text-ok',
}
/** The stripe down a row's left edge: nothing until it is posted somewhere. */
const STRIPE: Record<UploadVideo['state'], string> = { ready: '', shopee: 'bg-shopee', tiktok: 'bg-tiktok', both: 'bg-ok' }
const STICKER: Record<Platform, string> = { shopee: 'bg-shopee text-[#2a0c00] -rotate-3', tiktok: 'bg-tiktok text-[#002624] rotate-2' }
const TINT: Record<Platform, string> = { shopee: 'border-shopee/50 text-shopee', tiktok: 'border-tiktok/50 text-tiktok' }
const PLATFORMS: Platform[] = ['shopee', 'tiktok']

/** "10:12", or "6 Dec 10:12" when it was not today. */
function when(ts: number): string {
  const d = new Date(ts * 1000)
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${t}`
}

export default function Upload() {
  const qc = useQueryClient()
  const [account, setAccount] = useState('all')
  const [state, setState] = useState('ready')
  const [report, setReport] = useState<{ id: string; platform: Platform } | null>(null)
  const { data, isLoading, error } = useQuery({
    queryKey: ['upload', account, state],
    queryFn: () => {
      const q = new URLSearchParams()
      if (account !== 'all') q.set('account', account)
      if (state !== 'all') q.set('state', state)
      return api.get<UploadList>(`/api/upload${q.size ? `?${q}` : ''}`)
    },
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ['upload'] })
  const videos = data?.videos ?? []
  const open = videos.find((v) => v.id === report?.id)

  return (
    <>
      <PageHeader title="Upload" sub="Download finished videos and report where they were posted" />
      <Page className="grid gap-4">
        <div className="flex gap-2">
          <Select value={account} onValueChange={setAccount}>
            <SelectTrigger className="min-w-0 flex-1 sm:w-44 sm:flex-none" aria-label="Account">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All accounts</SelectItem>
              {(data?.accounts ?? []).map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={state} onValueChange={setState}>
            <SelectTrigger className="min-w-0 flex-1 sm:w-40 sm:flex-none" aria-label="State">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATES.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {error && <p className="text-sm text-bad">{(error as Error).message}</p>}
        {data && videos.length === 0 && (
          <Empty icon={<UploadCloud className="size-8" />} title="Nothing to upload">
            Videos marked ready to upload show up here.
          </Empty>
        )}
        <ul className="grid gap-3">
          {videos.map((v) => (
            <li key={v.id}>
              <Row video={v} onDone={refresh} onReport={(platform) => setReport({ id: v.id, platform })} />
            </li>
          ))}
        </ul>
      </Page>
      {open && report && <ReportPanel key={`${open.id}-${report.platform}`} video={open} platform={report.platform} limit={data?.limits[report.platform] ?? null} onClose={() => setReport(null)} onSaved={refresh} />}
    </>
  )
}

/** One video: its cover, what it is, where it stands, and its actions.
 * Narrow screens stack the actions under the details; wide ones put them in a right column. */
function Row({ video: v, onDone, onReport }: { video: UploadVideo; onDone: () => void; onReport: (p: Platform) => void }) {
  const dl = v.downloads
  const st = v.stats
  const facts = [
    st?.duration_out ? fmtSec(st.duration_out) : null,
    st?.size_mb ? `${Math.round(st.size_mb)} MB` : null,
    v.ready_at ? `ready ${when(v.ready_at)}` : null,
  ].filter(Boolean)
  const reports = PLATFORMS.filter((p) => v.posts[p]).map((p) => [p, v.posts[p]] as [Platform, PostReport])
  return (
    <Card className="relative overflow-hidden py-0">
      {STRIPE[v.state] && <span aria-hidden className={cn('absolute inset-y-0 left-0 w-1', STRIPE[v.state])} />}
      <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-3 p-3 @2xl/main:grid-cols-[96px_minmax(0,1fr)_minmax(200px,240px)] @2xl/main:gap-x-4">
        <Link to={`/jobs/${v.id}`} className="relative self-start overflow-hidden rounded-md ring-primary focus-visible:ring-2" aria-label={`Open ${jobTitle(v)}`}>
          <Thumb src={jobThumbUrl(v)} className="aspect-[9/16] w-full" />
          {reports.length > 0 && (
            <span className="absolute inset-x-1 bottom-1.5 grid justify-items-center gap-1">
              {reports.map(([p]) => (
                <span key={p} className={cn('inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] leading-none font-extrabold shadow-md shadow-black/50', STICKER[p])}>
                  <Check className="size-3" strokeWidth={3.5} />
                  {PLATFORM_NAMES[p]}
                </span>
              ))}
            </span>
          )}
        </Link>

        <div className="grid min-w-0 content-start gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Link to={`/jobs/${v.id}`} className="min-w-0 truncate font-semibold hover:text-primary">
              {jobTitle(v)}
            </Link>
            {v.video_id && <span className="font-mono text-[11px] text-muted-foreground">{v.video_id}</span>}
            <Badge className={STATE_STYLE[v.state]}>
              {v.state === 'both' ? <CheckCheck /> : v.state !== 'ready' && <Check />}
              {STATE_LABEL[v.state]}
            </Badge>
          </div>
          <p className="truncate text-sm">{v.product_name || 'No product'}</p>
          {v.cover?.title && (
            <p className="line-clamp-2 text-xs text-muted-foreground">
              Cover: <span className="text-foreground/90">{v.cover.title}</span>
              {v.cover.tagline && ` · ${v.cover.tagline}`}
            </p>
          )}
          {facts.length > 0 && <p className="text-xs tabular-nums text-muted-foreground">{facts.join(' · ')}</p>}
          <p className="text-xs text-muted-foreground">
            {v.account_name ? <span className="text-foreground/90">{v.account_name}</span> : <NeedsAccount className="text-xs" />}
            {' · '}
            {dl.count > 0 && dl.last_at ? `downloaded by ${dl.last_by ?? 'someone'} ${when(dl.last_at)}${dl.count > 1 ? ` (${dl.count} times)` : ''}` : 'Not downloaded yet'}
          </p>
          {reports.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {reports.map(([p, r]) => (
                <a
                  key={p}
                  href={r.video_url}
                  target="_blank"
                  rel="noreferrer"
                  className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs hover:border-primary hover:text-primary', TINT[p])}
                  title={`Reported by ${r.reported_by_name} ${when(r.reported_at)}`}
                >
                  {PLATFORM_NAMES[p]} · {r.link_ids.length} link{r.link_ids.length === 1 ? '' : 's'} <ExternalLink className="size-3" />
                </a>
              ))}
            </div>
          )}
        </div>

        {v.account_id && (
          <div className="col-span-2 grid content-start gap-2 @2xl/main:col-span-1">
            <DownloadButton job={{ id: v.id, status: v.status, n_thumbs: v.has_cover ? 1 : 0, download_name: v.download_name }} onDone={onDone} />
            <div className="grid grid-cols-2 gap-2">
              {PLATFORMS.map((p) =>
                v.posts[p] ? (
                  <Button key={p} size="sm" variant="outline" className={cn('bg-transparent', TINT[p])} onClick={() => onReport(p)}>
                    <Check strokeWidth={3} /> Edit {PLATFORM_NAMES[p]}
                  </Button>
                ) : (
                  <Button key={p} size="sm" variant="outline" onClick={() => onReport(p)}>
                    Report {PLATFORM_NAMES[p]}
                  </Button>
                ),
              )}
            </div>
          </div>
        )}
      </div>
    </Card>
  )
}
