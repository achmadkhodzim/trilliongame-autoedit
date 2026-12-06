import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Eye, Film, Loader2, PackageSearch, Scissors, Upload, UploadCloud } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ScrollRow } from '@/components/ScrollRow'
import { RunningCard, useNow } from '@/components/jobActivity'
import { jobThumbUrl, Page, PageHeader, Thumb } from '@/components/common'
import { DateRangePicker, useRangeChoice } from '@/components/DateRangePicker'
import { ResourceMonitor } from '@/components/ResourceMonitor'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api, fmtSec, jobTitle, STEP_LABEL, timeAgo, type UploadList } from '@/lib/api'
import { newTakes, perDay, perProduct, periodStats } from '@/lib/dashboard'
import { dayKey, rangeFor, rangeLabel } from '@/lib/dateRange'
import { uploadStats, type PostCount } from '@/lib/uploadStats'
import { markSeen, readSeen, useInputs } from '@/lib/newTakes'
import { useMe } from '@/lib/me'
import { cn } from '@/lib/utils'
import { useJobs } from '@/pages/Jobs'

// Chart colors, validated (dataviz validate_palette.js, dark, on the card surface #201c39).
const DONE = '#bd9800'
const FAILED = '#d94a4a'
// Shopee / TikTok bars: the label hues one step darker, validated the same way (all checks pass).
const SHOPEE = '#f26339'
const TIKTOK = '#1aa9a5'

const inputThumb = (name: string) => `/api/files/thumb?path=${encodeURIComponent(`input/${name}`)}`

export default function Dashboard() {
  const isOwner = useMe().data?.role === 'owner' // /api/system is owner only
  const nav = useNavigate()
  const { data: jobs = [] } = useJobs()
  const inputs = useInputs()
  // "New" means not in input/ the last time the Dashboard was seen. Marked on leaving (or when
  // the app is hidden/closed), so the marks stay visible while looking at them.
  const [seen] = useState(readSeen)
  const names = useRef<string[] | null>(null)
  useEffect(() => {
    if (inputs.data) names.current = inputs.data.map((v) => v.name)
  }, [inputs.data])
  useEffect(() => {
    const mark = () => names.current && markSeen(names.current)
    const onHide = () => document.visibilityState === 'hidden' && mark()
    window.addEventListener('pagehide', mark)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', mark)
      document.removeEventListener('visibilitychange', onHide)
      mark()
    }
  }, [])
  const now = useNow(60000)
  const [choice, setChoice] = useRangeChoice('dashboard-range')
  const range = rangeFor(choice, now)
  const label = rangeLabel(choice, now)
  // the same request as the Upload page with no filters, so the two share it
  const upload = useQuery({ queryKey: ['upload', 'all', 'all'], queryFn: () => api.get<UploadList>('/api/upload') })
  const up = uploadStats(upload.data?.videos ?? [], range)

  const takes = newTakes(inputs.data || [], seen)
  const freshNames = new Set(takes.fresh.map((v) => v.name))
  const needsLink = jobs.filter((j) => j.status === 'needs_product')
  const failed = jobs.filter((j) => j.status === 'failed')
  const running = jobs.filter((j) => j.status === 'running')
  // The worker runs one job at a time (match, then edit); the newest running one is the focus.
  const working = [...running].sort((a, b) => (b.started ?? 0) - (a.started ?? 0))
  const queued = jobs.filter((j) => j.status === 'queued').sort((a, b) => a.created - b.created)
  const period = periodStats(jobs, range)
  const days = perDay(jobs, range)
  const products = perProduct(jobs, range)
  const recent = jobs
    .filter((j) => j.status === 'done')
    .sort((a, b) => (b.finished ?? b.updated) - (a.finished ?? a.updated))
    .slice(0, 6)
  // one-by-one review, oldest first (same order as the job page's "next to review")
  const finished = jobs.filter((j) => j.status === 'done')
  const toReview = finished.filter((j) => !j.ready).sort((a, b) => a.created - b.created)
  const ready = finished.filter((j) => j.ready)
  const caughtUp = !takes.unedited.length && !needsLink.length && !failed.length && !toReview.length

  return (
    <>
      <PageHeader title="Dashboard" sub="What needs you, what is running, and how editing is going" />
      <Page className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {/* needs you */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Needs you</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            {caughtUp && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <CheckCircle2 className="size-4 text-ok" /> All caught up: no new takes, nothing waiting.
              </p>
            )}
            {takes.unedited.length > 0 && (
              <div className="grid gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Film className="size-4 text-primary" />
                  <span className="text-sm font-medium">
                    {takes.unedited.length} take{takes.unedited.length > 1 ? 's' : ''} not edited yet
                  </span>
                  {takes.fresh.length > 0 && (
                    <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">{takes.fresh.length} new</span>
                  )}
                  <div className="ml-auto flex gap-2">
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/files?path=input">Review</Link>
                    </Button>
                    <Button size="sm" onClick={() => nav('/new', { state: { videos: takes.unedited.map((v) => v.name) } })}>
                      <Scissors /> Edit all
                    </Button>
                  </div>
                </div>
                <ScrollRow innerClassName="gap-2">
                  {takes.unedited.slice(0, 8).map((v) => (
                    <Link key={v.name} to="/files?path=input" title={`${v.name} · ${timeAgo(v.modified)}`} className="relative w-16 shrink-0">
                      <Thumb src={inputThumb(v.name)} className="aspect-[9/16] w-16 rounded-md" />
                      {freshNames.has(v.name) && (
                        <span className="absolute left-1 top-1 rounded bg-primary px-1 text-[9px] font-bold text-primary-foreground">NEW</span>
                      )}
                      <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{v.name.replace(/\.[^.]+$/, '')}</span>
                    </Link>
                  ))}
                  {takes.unedited.length > 8 && (
                    <Link to="/files?path=input" className="flex aspect-[9/16] w-16 shrink-0 items-center justify-center rounded-md border text-xs text-muted-foreground hover:bg-accent">
                      +{takes.unedited.length - 8}
                    </Link>
                  )}
                </ScrollRow>
              </div>
            )}
            {toReview.length > 0 && (
              <div className="grid gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Eye className="size-4 text-primary" />
                  <span className="text-sm font-medium">
                    {toReview.length} edit{toReview.length > 1 ? 's' : ''} to review
                  </span>
                  <span className="text-xs text-muted-foreground">
                    · {ready.length} of {finished.length} ready to upload
                  </span>
                  <div className="ml-auto flex gap-2">
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/jobs?filter=review">List</Link>
                    </Button>
                    <Button size="sm" onClick={() => nav(`/jobs/${toReview[0].id}`)}>
                      <Eye /> Start reviewing
                    </Button>
                  </div>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted" title={`${ready.length} of ${finished.length} finished edits marked ready to upload`}>
                  <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${finished.length ? (ready.length / finished.length) * 100 : 0}%` }} />
                </div>
                <ScrollRow innerClassName="gap-2">
                  {toReview.slice(0, 8).map((j) => (
                    <Link key={j.id} to={`/jobs/${j.id}`} title={`${jobTitle(j)}${j.product_name ? ` · ${j.product_name}` : ''}`} className="w-16 shrink-0">
                      <Thumb src={jobThumbUrl(j)} className="aspect-[9/16] w-16 rounded-md" />
                      <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{jobTitle(j)}</span>
                    </Link>
                  ))}
                  {toReview.length > 8 && (
                    <Link to="/jobs?filter=review" className="flex aspect-[9/16] w-16 shrink-0 items-center justify-center rounded-md border text-xs text-muted-foreground hover:bg-accent">
                      +{toReview.length - 8}
                    </Link>
                  )}
                </ScrollRow>
              </div>
            )}
            {needsLink.length > 0 && (
              <AttentionRow icon={<PackageSearch className="size-4 text-amber-400" />} text={`${needsLink.length} edit${needsLink.length > 1 ? 's' : ''} waiting for a product link`} action="Add links" />
            )}
            {failed.length > 0 && (
              <AttentionRow icon={<AlertTriangle className="size-4 text-bad" />} text={`${failed.length} edit${failed.length > 1 ? 's' : ''} failed`} action="See why" />
            )}
          </CardContent>
        </Card>

        {/* now */}
        <div className="grid gap-4">
          <section className="grid min-w-0 gap-2">
            <h2 className="text-sm font-semibold">Now</h2>
            {working[0] && <RunningCard job={working[0]} compact />}
            {!running.length && <p className="rounded-xl border px-4 py-3 text-sm text-muted-foreground">Idle — nothing is editing right now.</p>}
            {(working.length > 1 || queued.length > 0) && (
              <Card className="gap-0 py-0">
                <p className="px-4 pt-2.5 pb-1 text-xs font-medium text-muted-foreground">Up next</p>
                <ol className="divide-y">
                  {working.slice(1).map((j) => (
                    <li key={j.id}>
                      <Link to={`/jobs/${j.id}`} className="flex items-center gap-3 px-4 py-2 text-sm hover:bg-accent/50">
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-run" />
                        <span className="min-w-0 flex-1 truncate">
                          {jobTitle(j)}{j.product_name && <span className="text-muted-foreground"> · {j.product_name}</span>}
                        </span>
                        <span className="text-xs text-muted-foreground">{STEP_LABEL[j.step || ''] || 'Running'}</span>
                      </Link>
                    </li>
                  ))}
                  {queued.slice(0, 5).map((j, i) => (
                    <li key={j.id}>
                      <Link to={`/jobs/${j.id}`} className="flex items-center gap-3 px-4 py-2 text-sm hover:bg-accent/50">
                        <span className="w-5 shrink-0 text-center font-mono text-xs text-muted-foreground">{i + 1}</span>
                        <span className="min-w-0 flex-1 truncate">
                          {jobTitle(j)}{j.product_name && <span className="text-muted-foreground"> · {j.product_name}</span>}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">queued {timeAgo(j.created)}</span>
                      </Link>
                    </li>
                  ))}
                  {queued.length > 5 && (
                    <li>
                      <Link to="/jobs" className="block px-4 py-2 text-xs text-muted-foreground hover:bg-accent/50">
                        +{queued.length - 5} more in the queue →
                      </Link>
                    </li>
                  )}
                </ol>
              </Card>
            )}
          </section>
          {isOwner && (
            <section className="grid min-w-0 gap-2">
              <h2 className="text-sm font-semibold">Machine</h2>
              <ResourceMonitor />
            </section>
          )}
        </div>

        {/* review */}
        <section className="grid gap-2">
          <h2 className="text-sm font-semibold">Review</h2>
          <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
            <Tile label="To review" value={String(toReview.length)} hint={toReview.length ? 'finished, not checked yet' : 'all checked'} to="/jobs?filter=review" icon={<Eye className="size-3.5" />} />
            <Tile label="Ready to upload" value={String(ready.length)} hint="watched and approved" to="/jobs?filter=ready" icon={<Upload className="size-3.5" />} />
            <Tile label="Reviewed" value={finished.length ? `${Math.round((ready.length / finished.length) * 100)}%` : '–'} hint={`of ${finished.length} finished edits`} />
            <Tile label="Marked ready, 7 days" value={String(ready.filter((j) => (j.ready ?? 0) > now - 7 * 86400).length)} hint="approved this week" />
          </div>
        </section>

        {/* history: everything below follows the date range */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
          <h2 className="text-sm font-semibold">{label}</h2>
          <DateRangePicker value={choice} onChange={setChoice} />
        </div>

        <section className="grid gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">Edits</h3>
          <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
            <Tile label="Edits finished" value={String(period.done)} />
            <Tile label="Raw → final" value={period.rawSec ? `${fmtSec(period.rawSec)} → ${fmtSec(period.finalSec)}` : '–'} />
            <Tile label="Cut out" value={period.cutPct == null ? '–' : `${period.cutPct}%`} hint="of the raw takes" />
            <Tile label="Time per edit" value={period.avgEditSec == null ? '–' : fmtSec(period.avgEditSec)} hint="average, start to finish" />
          </div>
        </section>

        <section className="grid gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">Uploads</h3>
          <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
            <Tile label="Posted on Shopee" value={String(up.shopee)} hint="reports in this range" icon={<Swatch color={SHOPEE} label="" />} />
            <Tile label="Posted on TikTok" value={String(up.tiktok)} hint="reports in this range" icon={<Swatch color={TIKTOK} label="" />} />
            <Tile label="Marked ready" value={String(up.markedReady)} hint="approved in this range" />
            <Tile
              label="Still to post"
              value={String(up.notPosted)}
              hint={up.onePlatform ? `now · +${up.onePlatform} on one platform only` : 'right now'}
              to="/upload"
              icon={<UploadCloud className="size-3.5" />}
            />
          </div>
        </section>

        {/* charts */}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @5xl/main:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">Edits per day</CardTitle>
              <div className="flex gap-3 text-xs text-muted-foreground">
                <Swatch color={DONE} label="Finished" />
                <Swatch color={FAILED} label="Failed" />
              </div>
            </CardHeader>
            <CardContent>
              <DayBars
                days={days.map((d) => ({ day: d.day, label: d.label, values: [d.done, d.failed] }))}
                series={[{ label: 'finished', color: DONE }, { label: 'failed', color: FAILED }]}
                empty="No edits in this range."
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Finished edits per product</CardTitle>
            </CardHeader>
            <CardContent>
              <ProductBars rows={products} />
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @5xl/main:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">Posts per day</CardTitle>
              <div className="flex gap-3 text-xs text-muted-foreground">
                <Swatch color={SHOPEE} label="Shopee" />
                <Swatch color={TIKTOK} label="TikTok" />
              </div>
            </CardHeader>
            <CardContent>
              <DayBars
                days={up.days.map((d) => ({ day: d.day, label: d.label, values: [d.shopee, d.tiktok] }))}
                series={[{ label: 'Shopee', color: SHOPEE }, { label: 'TikTok', color: TIKTOK }]}
                empty={upload.isLoading ? 'Loading…' : 'No posts reported in this range.'}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Who posted where</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              <PostRows title="Per account" rows={up.accounts} />
              <PostRows title="Per uploader" rows={up.uploaders} />
            </CardContent>
          </Card>
        </div>

        {/* recent */}
        <section className="grid gap-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Recently finished</h2>
            <Link to="/jobs" className="text-xs text-primary hover:underline">
              All jobs →
            </Link>
          </div>
          {recent.length ? (
            <div className="grid grid-cols-3 gap-3 @2xl/main:grid-cols-6">
              {recent.map((j) => (
                <Link key={j.id} to={`/jobs/${j.id}`} className="group grid gap-1">
                  <Thumb src={jobThumbUrl(j)} className="aspect-[9/16] w-full rounded-lg border transition group-hover:border-primary/60" />
                  <span className="truncate text-xs font-medium">{jobTitle(j)}</span>
                  <span className="truncate text-[11px] text-muted-foreground">{timeAgo(j.finished ?? j.updated)}</span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No finished edits yet.</p>
          )}
        </section>
      </Page>
    </>
  )
}

function AttentionRow({ icon, text, action }: { icon: ReactNode; text: string; action: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {icon}
      <span className="font-medium">{text}</span>
      <Button size="sm" variant="outline" className="ml-auto" asChild>
        <Link to="/jobs?filter=attention">{action}</Link>
      </Button>
    </div>
  )
}

function Tile({ label, value, hint, to, icon }: { label: string; value: string; hint?: string; to?: string; icon?: ReactNode }) {
  const body = (
    <>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon}
        {label}
        {to && <span className="ml-auto text-primary opacity-0 transition group-hover:opacity-100">→</span>}
      </p>
      <p className="mt-1 font-mono text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </>
  )
  return to ? (
    <Link to={to} className="group rounded-xl border bg-card px-4 py-3 transition hover:border-primary/60">
      {body}
    </Link>
  ) : (
    <div className="rounded-xl border bg-card px-4 py-3">{body}</div>
  )
}

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="size-2.5 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  )
}

type Series = { label: string; color: string }
type DayValues = { day: string; label: string; values: number[] }

/** Stacked columns, one per day: the first series at the base, 2px surface gap between parts. */
function DayBars({ days, series, empty: emptyText }: { days: DayValues[]; series: Series[]; empty: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const sum = (d: DayValues) => d.values.reduce((a, b) => a + b, 0)
  const max = Math.max(1, ...days.map(sum))
  const empty = days.every((d) => sum(d) === 0)
  const H = 128
  const h = hover == null ? null : days[hover]
  const today = dayKey(new Date())
  const describe = (d: DayValues) => series.map((s, i) => `${d.values[i]} ${s.label}`).join(' · ')
  return (
    <div className="grid gap-1">
      <div className="relative" style={{ height: H }}>
        {/* recessive grid: top value and baseline */}
        <div className="absolute inset-x-0 top-0 border-t border-dashed border-border" />
        {!empty && <span className="absolute -top-2 right-0 bg-card pl-1 font-mono text-[10px] tabular-nums text-muted-foreground">{max}</span>}
        <div className="absolute inset-x-0 bottom-0 border-t border-border" />
        {empty && <p className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">{emptyText}</p>}
        <div className="absolute inset-0 flex items-end gap-[2px]">
          {days.map((d, i) => {
            const parts = d.values.map((v, k) => ({ v, k })).filter((p) => p.v > 0) // base first
            return (
              <button
                key={d.day}
                type="button"
                aria-label={`${d.label}: ${describe(d)}`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                className={cn('flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-[2px] rounded-sm', hover === i && 'bg-accent/40')}
              >
                {[...parts].reverse().map((p, n) => (
                  <span
                    key={p.k}
                    className={cn('w-3/4 max-w-10', n === 0 && 'rounded-t-[4px]')}
                    style={{ height: Math.max(2, (p.v / max) * H - (p.k === parts[0].k ? 0 : 2)), background: series[p.k].color }}
                  />
                ))}
                {!parts.length && <span className="h-px w-3/4" />}
              </button>
            )
          })}
        </div>
        {h && (
          <div
            className={cn(
              'pointer-events-none absolute -top-1 z-10 -translate-y-full whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs shadow-md',
              hover! < 2 ? '' : hover! > days.length - 3 ? '-translate-x-full' : '-translate-x-1/2',
            )}
            style={{ left: `${((hover! + (hover! < 2 ? 0 : hover! > days.length - 3 ? 1 : 0.5)) / days.length) * 100}%` }}
          >
            <p className="font-medium">{h.label}</p>
            <p className="text-muted-foreground">{describe(h)}</p>
          </div>
        )}
      </div>
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span>{days[0]?.label}</span>
        {days.length > 2 && <span>{days[Math.floor(days.length / 2)]?.label}</span>}
        {days.length > 1 && <span>{days.at(-1)?.day === today ? 'Today' : days.at(-1)?.label}</span>}
      </div>
    </div>
  )
}

/** Posts per name: Shopee and TikTok side by side in one bar, numbers beside the name. */
function PostRows({ title, rows }: { title: string; rows: PostCount[] }) {
  const max = Math.max(1, ...rows.map((r) => r.shopee + r.tiktok))
  return (
    <div className="grid gap-1.5">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      {!rows.length && <p className="text-sm text-muted-foreground">No posts in this range.</p>}
      <ul className="grid gap-1.5">
        {rows.slice(0, 8).map((r) => (
          <li key={r.name} className="grid gap-1">
            <div className="flex justify-between gap-2 text-xs">
              <span className="truncate">{r.name}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                Shopee {r.shopee} · TikTok {r.tiktok}
              </span>
            </div>
            <div className="flex h-2.5 gap-[2px]" style={{ width: `${((r.shopee + r.tiktok) / max) * 100}%` }}>
              {r.shopee > 0 && <span className={cn('h-full', !r.tiktok && 'rounded-r-[4px]')} style={{ flex: r.shopee, background: SHOPEE }} />}
              {r.tiktok > 0 && <span className="h-full rounded-r-[4px]" style={{ flex: r.tiktok, background: TIKTOK }} />}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Horizontal bars, one per product (top 6, the rest folded into "Other"). */
/** Finished edits per product; a row opens that product's videos on the Jobs page. */
function ProductBars({ rows }: { rows: { id: string | null; name: string; n: number }[] }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No finished edits yet.</p>
  const top = rows.slice(0, 6)
  const rest = rows.slice(6).reduce((a, r) => a + r.n, 0)
  const list = rest ? [...top, { id: null, name: 'Other', n: rest }] : top
  const max = Math.max(...list.map((r) => r.n))
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
      {list.map((r) => (
        <li key={r.id || r.name}>
          <Link
            to={r.id ? `/jobs?product=${encodeURIComponent(r.id)}&filter=done` : '/jobs?filter=done'}
            title={`${r.name}: ${r.n} finished — show the videos`}
            className="group grid grid-cols-[minmax(0,1fr)] gap-1 rounded-md px-1.5 py-1 hover:bg-accent/50"
          >
            <div className="flex justify-between gap-2 text-xs">
              <span className="truncate group-hover:underline">{r.name}</span>
              <span className="font-mono tabular-nums text-muted-foreground">{r.n}</span>
            </div>
            <div className="h-2.5 w-full">
              <div className="h-full rounded-r-[4px]" style={{ width: `${(r.n / max) * 100}%`, background: DONE }} />
            </div>
          </Link>
        </li>
      ))}
    </ul>
  )
}
