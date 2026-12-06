import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, CheckCheck, ExternalLink, UploadCloud } from 'lucide-react'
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
import { firstDir, postedAt, SORT_LABEL, sortUploads, type SortDir, type SortKey } from '@/lib/uploadSort'
import { cn } from '@/lib/utils'

const STATES = [
  { value: 'all', label: 'All' },
  { value: 'ready', label: 'Not posted yet' },
  { value: 'shopee', label: 'Shopee only' },
  { value: 'tiktok', label: 'TikTok only' },
  { value: 'both', label: 'Posted on both' },
]
const STATE_LABEL: Record<UploadVideo['state'], string> = { ready: 'Not posted yet', shopee: 'Shopee only', tiktok: 'TikTok only', both: 'Posted on both' }
/** Solid labels, dark text on each colour so they read at a glance. */
const STATE_STYLE: Record<UploadVideo['state'], string> = {
  ready: 'bg-bad text-[#2b0606]',
  shopee: 'bg-shopee font-bold text-white',
  tiktok: 'bg-tiktok text-[#002624]',
  both: 'bg-ok text-[#00261c]',
}
const TINT: Record<Platform, string> = { shopee: 'border-shopee text-shopee', tiktok: 'border-tiktok text-tiktok' }
const PLATFORMS: Platform[] = ['shopee', 'tiktok']
const SORT_KEY = 'upload-sort'

/** "10:12", or "6 Dec 10:12" when it was not today. */
function when(ts: number): string {
  const d = new Date(ts * 1000)
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${t}`
}

type Sort = { key: SortKey; dir: SortDir }
function savedSort(): Sort {
  try {
    const s = JSON.parse(localStorage.getItem(SORT_KEY) ?? '') as Sort
    if (s.key in SORT_LABEL && (s.dir === 'asc' || s.dir === 'desc')) return s
  } catch { /* none saved */ }
  return { key: 'ready', dir: 'desc' }
}

export default function Upload() {
  const qc = useQueryClient()
  const [account, setAccount] = useState('all')
  const [state, setState] = useState('ready')
  const [sort, setSortState] = useState<Sort>(savedSort)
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
  const setSort = (s: Sort) => {
    setSortState(s)
    localStorage.setItem(SORT_KEY, JSON.stringify(s))
  }
  /** A column header: the first click sorts by it, the next one flips the direction. */
  const sortBy = (key: SortKey) => setSort(sort.key === key ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: firstDir(key) })
  const videos = sortUploads(data?.videos ?? [], sort.key, sort.dir)
  const open = videos.find((v) => v.id === report?.id)
  const onReport = (id: string) => (platform: Platform) => setReport({ id, platform })

  return (
    <>
      <PageHeader title="Upload" sub="Download finished videos and report where they were posted" />
      <Page className="grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap gap-2">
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
            <SelectTrigger className="min-w-0 flex-1 sm:w-40 sm:flex-none" aria-label="Upload status">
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
        {videos.length > 0 && <UploadTable videos={videos} sort={sort} onSort={sortBy} onDone={refresh} onReport={onReport} />}
      </Page>
      {open && report && <ReportPanel key={`${open.id}-${report.platform}`} video={open} platform={report.platform} limit={data?.limits[report.platform] ?? null} onClose={() => setReport(null)} onSaved={refresh} />}
    </>
  )
}

function reportsOf(v: UploadVideo): [Platform, PostReport][] {
  return PLATFORMS.filter((p) => v.posts[p]).map((p) => [p, v.posts[p]] as [Platform, PostReport])
}

function facts(v: UploadVideo): string[] {
  const st = v.stats
  return [st?.duration_out ? fmtSec(st.duration_out) : null, st?.size_mb ? `${Math.round(st.size_mb)} MB` : null].filter((x): x is string => !!x)
}

function downloadsText(v: UploadVideo): string {
  const dl = v.downloads
  return dl.count > 0 && dl.last_at ? `downloaded by ${dl.last_by ?? 'someone'} ${when(dl.last_at)}${dl.count > 1 ? ` (${dl.count} times)` : ''}` : 'Not downloaded yet'
}

function StateBadge({ state }: { state: UploadVideo['state'] }) {
  return (
    <Badge className={STATE_STYLE[state]}>
      {state === 'both' ? <CheckCheck /> : state !== 'ready' && <Check />}
      {STATE_LABEL[state]}
    </Badge>
  )
}

function ReportChips({ v }: { v: UploadVideo }) {
  return reportsOf(v).map(([p, r]) => (
    <a
      key={p}
      href={r.video_url}
      target="_blank"
      rel="noreferrer"
      className={cn('inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap hover:border-primary hover:text-primary', TINT[p])}
      title={`Reported by ${r.reported_by_name} ${when(r.reported_at)}`}
    >
      {PLATFORM_NAMES[p]} · {r.link_ids.length} link{r.link_ids.length === 1 ? '' : 's'} <ExternalLink className="size-3" />
    </a>
  ))
}

/** Report (not posted yet) or Edit (posted, ticked and in the platform's colour). */
function ReportButtons({ v, onReport }: { v: UploadVideo; onReport: (p: Platform) => void }) {
  return PLATFORMS.map((p) =>
    v.posts[p] ? (
      <Button key={p} size="sm" variant="outline" className={cn('bg-transparent', TINT[p])} onClick={() => onReport(p)} title={`Edit the ${PLATFORM_NAMES[p]} report`}>
        <Check strokeWidth={3} /> {PLATFORM_NAMES[p]}
      </Button>
    ) : (
      <Button key={p} size="sm" variant="outline" onClick={() => onReport(p)} title={`Report where it was posted on ${PLATFORM_NAMES[p]}`}>
        {PLATFORM_NAMES[p]}
      </Button>
    ),
  )
}

/** A sortable column header: shows which way the table is sorted when it is the sort column. */
function Head({ k, sort, onSort, children }: { k: SortKey; sort: Sort; onSort: (k: SortKey) => void; children: React.ReactNode }) {
  const on = sort.key === k
  const Icon = !on ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className="px-2.5 py-2 font-medium">
      <button type="button" onClick={() => onSort(k)} className={cn('inline-flex items-center gap-1 rounded whitespace-nowrap hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', on && 'text-foreground')}>
        {children}
        <Icon className={cn('size-3.5', !on && 'opacity-40')} />
      </button>
    </th>
  )
}

/** One line per video, sorted by clicking a column header. Narrow screens scroll it sideways. */
function UploadTable({ videos, sort, onSort, onDone, onReport }: { videos: UploadVideo[]; sort: Sort; onSort: (k: SortKey) => void; onDone: () => void; onReport: (id: string) => (p: Platform) => void }) {
  const h = { sort, onSort }
  return (
    <Card className="relative overflow-x-auto py-0">
      <table className="w-full min-w-[980px] text-sm">
        <thead className="border-b text-left text-xs text-muted-foreground">
          <tr>
            <th className="w-14 px-2.5 py-2">
              <span className="sr-only">Cover</span>
            </th>
            <Head k="file" {...h}>File</Head>
            <Head k="video_id" {...h}>Video id</Head>
            <Head k="product" {...h}>Product</Head>
            <Head k="state" {...h}>Status</Head>
            <Head k="ready" {...h}>Ready</Head>
            <Head k="posted" {...h}>Posted</Head>
            <th className="px-2.5 py-2 text-right font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {videos.map((v) => {
            const posted = postedAt(v)
            return (
              <tr key={v.id} className="border-b align-top last:border-0 hover:bg-muted/40">
                <td className="px-2.5 py-2">
                  <Link to={`/jobs/${v.id}`} className="block w-10 overflow-hidden rounded ring-primary focus-visible:ring-2" aria-label={`Open ${jobTitle(v)}`}>
                    <Thumb src={jobThumbUrl(v)} className="aspect-[9/16] w-full" />
                  </Link>
                </td>
                <td className="max-w-52 min-w-36 px-2.5 py-2">
                  <Link to={`/jobs/${v.id}`} className="block truncate font-semibold hover:text-primary">
                    {jobTitle(v)}
                  </Link>
                  <p className="text-xs tabular-nums text-muted-foreground">{facts(v).join(' · ')}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {v.account_name ? <span className="text-foreground/90">{v.account_name}</span> : <NeedsAccount className="text-xs" />}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground" title={downloadsText(v)}>
                    {downloadsText(v)}
                  </p>
                </td>
                <td className="px-2.5 py-2 font-mono text-xs whitespace-nowrap text-muted-foreground">{v.video_id ?? '–'}</td>
                <td className="max-w-60 px-2.5 py-2">
                  <p className="truncate">{v.product_name || <span className="text-muted-foreground">No product</span>}</p>
                  {v.cover?.title && (
                    <p className="truncate text-xs text-muted-foreground" title={[v.cover.title, v.cover.tagline].filter(Boolean).join(' · ')}>
                      Cover: {v.cover.title}
                    </p>
                  )}
                </td>
                <td className="px-2.5 py-2">
                  <div className="grid min-w-max gap-1">
                    <StateBadge state={v.state} />
                    <ReportChips v={v} />
                  </div>
                </td>
                <td className="px-2.5 py-2 text-xs whitespace-nowrap tabular-nums text-muted-foreground">{v.ready_at ? when(v.ready_at) : '–'}</td>
                <td className="px-2.5 py-2 text-xs whitespace-nowrap tabular-nums text-muted-foreground">{posted ? when(posted) : '–'}</td>
                <td className="px-2.5 py-2">
                  {v.account_id ? (
                    <div className="ml-auto grid w-44 grid-cols-2 gap-1.5 [&>*:first-child]:col-span-2">
                      <DownloadButton compact job={{ id: v.id, status: v.status, n_thumbs: v.has_cover ? 1 : 0, download_name: v.download_name }} onDone={onDone} />
                      <ReportButtons v={v} onReport={onReport(v.id)} />
                    </div>
                  ) : (
                    <p className="text-right">
                      <NeedsAccount className="text-xs" />
                    </p>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </Card>
  )
}
