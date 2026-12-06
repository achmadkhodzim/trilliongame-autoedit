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
const STATE_STYLE: Record<UploadVideo['state'], string> = {
  ready: 'bg-bad/15 text-bad',
  shopee: 'bg-shopee/15 text-shopee',
  tiktok: 'bg-tiktok/15 text-tiktok',
  both: 'bg-ok/15 text-ok',
}
/** The stripe down a card's left edge: nothing until it is posted somewhere. */
const STRIPE: Record<UploadVideo['state'], string> = { ready: '', shopee: 'bg-shopee', tiktok: 'bg-tiktok', both: 'bg-ok' }
const STICKER: Record<Platform, string> = { shopee: 'bg-shopee text-[#2a0c00] -rotate-3', tiktok: 'bg-tiktok text-[#002624] rotate-2' }
const TINT: Record<Platform, string> = { shopee: 'border-shopee/50 text-shopee', tiktok: 'border-tiktok/50 text-tiktok' }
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
      <Page className="grid max-w-7xl gap-4">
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
          {/* the table sorts by its headers; the cards need a menu */}
          <div className="flex w-full gap-2 sm:ml-auto sm:w-auto @5xl/main:hidden">
            <Select value={sort.key} onValueChange={(k) => setSort({ key: k as SortKey, dir: firstDir(k as SortKey) })}>
              <SelectTrigger className="min-w-0 flex-1 sm:w-40 sm:flex-none" aria-label="Sort by">
                <span className="text-muted-foreground">Sort:</span> <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {SORT_LABEL[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="outline" size="icon" onClick={() => setSort({ ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' })} aria-label={sort.dir === 'asc' ? 'Ascending; switch to descending' : 'Descending; switch to ascending'}>
              {sort.dir === 'asc' ? <ArrowUp /> : <ArrowDown />}
            </Button>
          </div>
        </div>
        {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {error && <p className="text-sm text-bad">{(error as Error).message}</p>}
        {data && videos.length === 0 && (
          <Empty icon={<UploadCloud className="size-8" />} title="Nothing to upload">
            Videos marked ready to upload show up here.
          </Empty>
        )}
        {videos.length > 0 && (
          <>
            <ul className="grid gap-3 @5xl/main:hidden">
              {videos.map((v) => (
                <li key={v.id}>
                  <CardRow video={v} onDone={refresh} onReport={onReport(v.id)} />
                </li>
              ))}
            </ul>
            <UploadTable videos={videos} sort={sort} onSort={sortBy} onDone={refresh} onReport={onReport} />
          </>
        )}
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
function ReportButtons({ v, onReport, short = false }: { v: UploadVideo; onReport: (p: Platform) => void; short?: boolean }) {
  return PLATFORMS.map((p) =>
    v.posts[p] ? (
      <Button key={p} size="sm" variant="outline" className={cn('bg-transparent', TINT[p])} onClick={() => onReport(p)} title={`Edit the ${PLATFORM_NAMES[p]} report`}>
        <Check strokeWidth={3} /> {short ? PLATFORM_NAMES[p] : `Edit ${PLATFORM_NAMES[p]}`}
      </Button>
    ) : (
      <Button key={p} size="sm" variant="outline" onClick={() => onReport(p)} title={`Report where it was posted on ${PLATFORM_NAMES[p]}`}>
        {short ? PLATFORM_NAMES[p] : `Report ${PLATFORM_NAMES[p]}`}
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

/** Wide screens: one line per video, sorted by clicking a column header. */
function UploadTable({ videos, sort, onSort, onDone, onReport }: { videos: UploadVideo[]; sort: Sort; onSort: (k: SortKey) => void; onDone: () => void; onReport: (id: string) => (p: Platform) => void }) {
  const h = { sort, onSort }
  return (
    <Card className="hidden overflow-x-auto py-0 @5xl/main:block">
      <table className="w-full text-sm">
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
                  <div className="grid gap-1">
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
                      <ReportButtons short v={v} onReport={onReport(v.id)} />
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

/** Narrow screens: one card per video, its actions stacked under the details. */
function CardRow({ video: v, onDone, onReport }: { video: UploadVideo; onDone: () => void; onReport: (p: Platform) => void }) {
  const reports = reportsOf(v)
  const line = [...facts(v), v.ready_at ? `ready ${when(v.ready_at)}` : null].filter(Boolean)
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
            <StateBadge state={v.state} />
          </div>
          <p className="truncate text-sm">{v.product_name || 'No product'}</p>
          {v.cover?.title && (
            <p className="line-clamp-2 text-xs text-muted-foreground">
              Cover: <span className="text-foreground/90">{v.cover.title}</span>
              {v.cover.tagline && ` · ${v.cover.tagline}`}
            </p>
          )}
          {line.length > 0 && <p className="text-xs tabular-nums text-muted-foreground">{line.join(' · ')}</p>}
          <p className="text-xs text-muted-foreground">
            {v.account_name ? <span className="text-foreground/90">{v.account_name}</span> : <NeedsAccount className="text-xs" />}
            {' · '}
            {downloadsText(v)}
          </p>
          {reports.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              <ReportChips v={v} />
            </div>
          )}
        </div>

        {v.account_id && (
          <div className="col-span-2 grid content-start gap-2 @2xl/main:col-span-1">
            <DownloadButton job={{ id: v.id, status: v.status, n_thumbs: v.has_cover ? 1 : 0, download_name: v.download_name }} onDone={onDone} />
            <div className="grid grid-cols-2 gap-2">
              <ReportButtons v={v} onReport={onReport} />
            </div>
          </div>
        )}
      </div>
    </Card>
  )
}
