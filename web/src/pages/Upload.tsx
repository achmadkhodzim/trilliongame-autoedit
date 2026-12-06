import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, CheckCheck, ExternalLink, UploadCloud } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Empty, jobThumbUrl, Page, PageHeader, Thumb } from '@/components/common'
import { DownloadButton, NeedsAccount } from '@/components/DownloadButton'
import { PLATFORM_NAMES, ReportPanel } from '@/components/upload/ReportPanel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, fmtSec, jobTitle, type Platform, type PostReport, type UploadList, type UploadVideo } from '@/lib/api'
import { fmtDate, fmtTime, useT, type Messages } from '@/lib/i18n'
import { firstDir, isSortKey, postedAt, sortLabel, sortUploads, type SortDir, type SortKey } from '@/lib/uploadSort'
import { afterReport } from '@/lib/uploadState'
import { cn } from '@/lib/utils'

const STATES: UploadVideo['state'][] = ['ready', 'shopee', 'tiktok', 'both']
/** Solid labels, dark text on each colour so they read at a glance. */
const STATE_STYLE: Record<UploadVideo['state'], string> = {
  ready: 'bg-bad text-on-bad',
  shopee: 'bg-shopee font-bold text-on-shopee',
  tiktok: 'bg-tiktok text-on-tiktok',
  both: 'bg-ok text-on-ok',
}
const TINT: Record<Platform, string> = { shopee: 'border-shopee text-shopee', tiktok: 'border-tiktok text-tiktok' }
/** Report buttons say the state themselves: a bold outline to act on, a solid fill once posted. */
const TO_REPORT: Record<Platform, string> = {
  shopee: 'border-2 border-shopee bg-transparent text-shopee hover:bg-shopee/10 hover:text-shopee dark:border-shopee dark:bg-transparent dark:hover:bg-shopee/10',
  tiktok: 'border-2 border-tiktok bg-transparent text-tiktok hover:bg-tiktok/10 hover:text-tiktok dark:border-tiktok dark:bg-transparent dark:hover:bg-tiktok/10',
}
const REPORTED: Record<Platform, string> = {
  shopee: 'bg-shopee font-bold text-on-shopee hover:bg-shopee/90',
  tiktok: 'bg-tiktok text-on-tiktok hover:bg-tiktok/90',
}
/** Chunky, pressable: 44px to tap on a phone, 40px on the PC. */
const TAP = 'h-11 rounded-full font-semibold transition-[border-radius,background-color] duration-300 ease-spring active:rounded-[0.75rem] md:h-10'
/** The row lights up in the platform's colour for a moment after its report is saved. */
const LIT_ROW: Record<Platform, string> = { shopee: 'bg-shopee/15', tiktok: 'bg-tiktok/15' }
const LIT_CELL: Record<Platform, string> = {
  shopee: 'bg-linear-to-r from-shopee/15 to-shopee/15',
  tiktok: 'bg-linear-to-r from-tiktok/15 to-tiktok/15',
}
const LIT_MS = 1400
const PLATFORMS: Platform[] = ['shopee', 'tiktok']
const SORT_KEY = 'upload-sort'
type Lit = { id: string; platform: Platform }

/** "10:12", or "6 Dec 10:12" when it was not today. */
function when(ts: number): string {
  const t = fmtTime(ts)
  return new Date(ts * 1000).toDateString() === new Date().toDateString() ? t : `${fmtDate(ts, { day: 'numeric', month: 'short' })} ${t}`
}

type Sort = { key: SortKey; dir: SortDir }
function savedSort(): Sort {
  try {
    const s = JSON.parse(localStorage.getItem(SORT_KEY) ?? '') as Sort
    if (isSortKey(s.key) && (s.dir === 'asc' || s.dir === 'desc')) return s
  } catch { /* none saved */ }
  return { key: 'ready', dir: 'desc' }
}

export default function Upload() {
  const t = useT()
  const qc = useQueryClient()
  const [account, setAccount] = useState('all')
  const [state, setState] = useState('ready')
  const [sort, setSortState] = useState<Sort>(savedSort)
  const [report, setReport] = useState<{ id: string; platform: Platform } | null>(null)
  const [lit, setLit] = useState<Lit | null>(null)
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
  // A saved report lights its row first; the list refreshes after (the row may then leave the filter).
  useEffect(() => {
    if (!lit) return
    const t = setTimeout(() => {
      setLit(null)
      qc.invalidateQueries({ queryKey: ['upload'] })
    }, LIT_MS)
    return () => clearTimeout(t)
  }, [lit, qc])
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
      <PageHeader title={t.upload.title} sub={t.upload.sub} />
      <Page className="grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap gap-2">
          <Select value={account} onValueChange={setAccount}>
            <SelectTrigger className="min-w-0 flex-1 sm:w-44 sm:flex-none" aria-label={t.upload.account}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t.upload.allAccounts}</SelectItem>
              {(data?.accounts ?? []).map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={state} onValueChange={setState}>
            <SelectTrigger className="min-w-0 flex-1 sm:w-40 sm:flex-none" aria-label={t.upload.uploadStatus}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t.common.all}</SelectItem>
              {STATES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t.upload.state[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {isLoading && <p className="text-sm text-muted-foreground">{t.common.loading}</p>}
        {error && <p className="text-sm text-bad">{(error as Error).message}</p>}
        {data && videos.length === 0 && (
          <Empty icon={<UploadCloud className="size-8" />} title={t.upload.emptyTitle}>
            {t.upload.emptyBody}
          </Empty>
        )}
        {videos.length > 0 && <UploadTable videos={videos} sort={sort} lit={lit} onSort={sortBy} onDone={refresh} onReport={onReport} />}
      </Page>
      {open && report && (
        <ReportPanel
          key={`${open.id}-${report.platform}`}
          video={open}
          platform={report.platform}
          limit={data?.limits[report.platform] ?? null}
          onClose={() => setReport(null)}
          onSaved={(kind) => (kind === 'saved' ? setLit({ id: open.id, platform: report.platform }) : refresh())}
        />
      )}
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

function downloadsText(v: UploadVideo, t: Messages): string {
  const dl = v.downloads
  return dl.count > 0 && dl.last_at ? `${t.upload.downloadedBy(dl.last_by ?? t.upload.someone, when(dl.last_at))}${dl.count > 1 ? t.upload.downloadedTimes(dl.count) : ''}` : t.upload.notDownloaded
}

function StateBadge({ state, pop = false }: { state: UploadVideo['state']; pop?: boolean }) {
  const t = useT()
  return (
    <Badge className={cn(STATE_STYLE[state], pop && 'animate-in fade-in zoom-in-50 duration-300 ease-out')}>
      {state === 'both' ? <CheckCheck /> : state !== 'ready' && <Check />}
      {t.upload.state[state]}
    </Badge>
  )
}

function ReportChips({ v }: { v: UploadVideo }) {
  const t = useT()
  return reportsOf(v).map(([p, r]) => (
    <a
      key={p}
      href={r.video_url}
      target="_blank"
      rel="noreferrer"
      className={cn('inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap hover:border-primary hover:text-primary', TINT[p])}
      title={t.upload.reportedBy(r.reported_by_name, when(r.reported_at))}
    >
      {PLATFORM_NAMES[p]} · {t.upload.nLinks(r.link_ids.length)} <ExternalLink className="size-3" />
    </a>
  ))
}

/** Report (not posted yet: a bold outline) or Edit (posted: solid in the platform's colour, ticked). */
function ReportButtons({ v, lit, onReport }: { v: UploadVideo; lit: Platform | null; onReport: (p: Platform) => void }) {
  const t = useT()
  return PLATFORMS.map((p) =>
    v.posts[p] || lit === p ? (
      <Button key={p} size="sm" className={cn(TAP, REPORTED[p])} onClick={() => onReport(p)} title={t.upload.editReportOf(PLATFORM_NAMES[p])}>
        <Check strokeWidth={3} /> {PLATFORM_NAMES[p]}
      </Button>
    ) : (
      <Button key={p} size="sm" variant="outline" className={cn(TAP, TO_REPORT[p])} onClick={() => onReport(p)} title={t.upload.reportOn(PLATFORM_NAMES[p])}>
        {PLATFORM_NAMES[p]}
      </Button>
    ),
  )
}

/** A sortable column header: shows which way the table is sorted when it is the sort column. */
function Head({ k, sort, onSort, children }: { k: SortKey; sort: Sort; onSort: (k: SortKey) => void; children: React.ReactNode }) {
  const t = useT()
  const on = sort.key === k
  const Icon = !on ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className="px-2.5 py-2 font-medium">
      <button type="button" onClick={() => onSort(k)} title={t.upload.sortBy(sortLabel(k))} className={cn('inline-flex items-center gap-1 rounded whitespace-nowrap hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', on && 'text-foreground')}>
        {children}
        <Icon className={cn('size-3.5', !on && 'opacity-40')} />
      </button>
    </th>
  )
}

/** One line per video, sorted by clicking a column header. Narrow screens scroll it sideways. */
function UploadTable({ videos, sort, lit, onSort, onDone, onReport }: { videos: UploadVideo[]; sort: Sort; lit: Lit | null; onSort: (k: SortKey) => void; onDone: () => void; onReport: (id: string) => (p: Platform) => void }) {
  const t = useT()
  const h = { sort, onSort }
  return (
    <Card className="relative overflow-x-auto py-0">
      <table className="w-full min-w-[980px] text-sm">
        <thead className="border-b text-left text-xs text-muted-foreground">
          <tr>
            <th className="w-14 px-2.5 py-2">
              <span className="sr-only">{t.upload.col.cover}</span>
            </th>
            <Head k="file" {...h}>{t.upload.col.file}</Head>
            <Head k="video_id" {...h}>{t.upload.col.videoId}</Head>
            <Head k="product" {...h}>{t.upload.col.product}</Head>
            <Head k="state" {...h}>{t.upload.col.status}</Head>
            <Head k="ready" {...h}>{t.upload.col.ready}</Head>
            <Head k="posted" {...h}>{t.upload.col.posted}</Head>
            <th className="sticky right-0 z-10 border-l bg-card px-2.5 py-2 text-right font-medium">
              <span className="sr-only">{t.upload.col.actions}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {videos.map((v) => {
            const posted = postedAt(v)
            const glow = lit?.id === v.id ? lit.platform : null
            const state = glow ? afterReport(v.state, glow) : v.state
            return (
              <tr key={v.id} className={cn('group border-b align-top transition-colors duration-500 ease-out last:border-0', glow ? LIT_ROW[glow] : 'hover:bg-muted/40')}>
                <td className="px-2.5 py-2">
                  <Link to={`/jobs/${v.id}`} className="block w-12 overflow-hidden rounded-md ring-primary focus-visible:ring-2" aria-label={t.upload.openName(jobTitle(v))}>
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
                  <p className="truncate text-[11px] text-muted-foreground" title={downloadsText(v, t)}>
                    {downloadsText(v, t)}
                  </p>
                </td>
                <td className="px-2.5 py-2 font-mono text-xs whitespace-nowrap text-muted-foreground">{v.video_id ?? '–'}</td>
                <td className="max-w-60 px-2.5 py-2">
                  <p className="truncate">{v.product_name || <span className="text-muted-foreground">{t.upload.noProduct}</span>}</p>
                  {v.cover?.title && (
                    <p className="truncate text-xs text-muted-foreground" title={[v.cover.title, v.cover.tagline].filter(Boolean).join(' · ')}>
                      {t.upload.coverTitle(v.cover.title)}
                    </p>
                  )}
                </td>
                <td className="px-2.5 py-2">
                  <div className="grid min-w-max gap-1">
                    <StateBadge key={state} state={state} pop={!!glow} />
                    <ReportChips v={v} />
                  </div>
                </td>
                <td className="px-2.5 py-2 text-xs whitespace-nowrap tabular-nums text-muted-foreground">{v.ready_at ? when(v.ready_at) : '–'}</td>
                <td className="px-2.5 py-2 text-xs whitespace-nowrap tabular-nums text-muted-foreground">{posted ? when(posted) : '–'}</td>
                {/* stays on screen while a phone scrolls the table sideways */}
                <td
                  className={cn(
                    'sticky right-0 z-10 border-l bg-card px-2.5 py-2 transition-colors duration-500 ease-out',
                    glow ? LIT_CELL[glow] : 'group-hover:bg-linear-to-r group-hover:from-muted/40 group-hover:to-muted/40',
                  )}
                >
                  {v.account_id ? (
                    <div className="ml-auto grid w-40 grid-cols-2 gap-2 md:w-44 [&>*:first-child]:col-span-2">
                      <DownloadButton compact className={TAP} job={{ id: v.id, status: v.status, n_thumbs: v.has_cover ? 1 : 0, download_name: v.download_name }} onDone={onDone} />
                      <ReportButtons v={v} lit={glow} onReport={onReport(v.id)} />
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
