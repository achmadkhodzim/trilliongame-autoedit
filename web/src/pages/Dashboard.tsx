import { AlertTriangle, CheckCircle2, Coins, Eye, Loader2, PackageSearch } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ScrollRow } from '@/components/ScrollRow'
import { RunningCard, useNow } from '@/components/jobActivity'
import { jobThumbUrl, Page, PageHeader, Thumb } from '@/components/common'
import { useRangeChoice } from '@/components/DateRangePicker'
import { DayView } from '@/components/dashboard/DayView'
import { ProductDayTable } from '@/components/dashboard/ProductDayTable'
import { NowStrip } from '@/components/dashboard/NowStrip'
import { Tile } from '@/components/dashboard/Tile'
import { TakeQueue } from '@/components/TakeQueue'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useActiveAccount, useUploadList } from '@/lib/activeAccount'
import { fmtSec, jobTitle, stepLabel, timeAgo } from '@/lib/api'
import { newTakes, periodStats } from '@/lib/dashboard'
import { rangeFor } from '@/lib/dateRange'
import { clampRange, useDaybook } from '@/lib/daybook'
import { uploadStats, type PostCount } from '@/lib/uploadStats'
import { markSeen, readSeen, useInputs } from '@/lib/newTakes'
import { useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'
import { TaskList } from '@/components/tasks/TaskList'
import { cn } from '@/lib/utils'
import { useJobs } from '@/pages/Jobs'

// Shopee / TikTok bars: the label hues one step darker, validated the same way (all checks pass).
const SHOPEE = 'var(--chart-shopee)'
const TIKTOK = 'var(--chart-tiktok)'

export default function Dashboard() {
  const t = useT()
  const d = t.dashboard
  const role = useMe().data?.role
  const canEdit = role === 'owner' || role === 'uploader' // may start edits (POST /api/jobs)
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
  // the same request as the Upload page with no filters, so the two share it
  const [account] = useActiveAccount()
  const upload = useUploadList(account)
  const book = useDaybook(clampRange(range), account)
  const up = uploadStats(upload.data?.videos ?? [], range, d.noAccount)

  const takes = newTakes(inputs.data || [], seen)
  const freshNames = new Set(takes.fresh.map((v) => v.name))
  const needsLink = jobs.filter((j) => j.status === 'needs_product')
  const failed = jobs.filter((j) => j.status === 'failed')
  const running = jobs.filter((j) => j.status === 'running')
  // The worker runs one job at a time (match, then edit); the newest running one is the focus.
  const working = [...running].sort((a, b) => (b.started ?? 0) - (a.started ?? 0))
  const queued = jobs.filter((j) => j.status === 'queued').sort((a, b) => a.created - b.created)
  const period = periodStats(jobs, range)
  const recent = jobs
    .filter((j) => j.status === 'done')
    .sort((a, b) => (b.finished ?? b.updated) - (a.finished ?? a.updated))
    .slice(0, 6)
  // one-by-one review, oldest first (same order as the job page's "next to review")
  const finished = jobs.filter((j) => j.status === 'done')
  const toReview = finished.filter((j) => !j.ready).sort((a, b) => a.created - b.created)
  const ready = finished.filter((j) => j.ready)
  const othersWaiting = needsLink.length > 0 || failed.length > 0 || toReview.length > 0
  const caughtUp = !takes.unedited.length && !othersWaiting
  const onlyTakes = !othersWaiting // the queue card above says it all

  return (
    <>
      <PageHeader title={d.title} sub={d.sub} />
      <Page className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {role === 'owner' && (
          <Link to="/commission" className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 transition hover:border-primary/60 md:hidden">
            <Coins className="size-5 text-muted-foreground" />
            <span className="grid min-w-0">
              <span className="text-sm font-medium">{t.shell.nav.commission}</span>
              <span className="truncate text-xs text-muted-foreground">{t.commission.navHint}</span>
            </span>
          </Link>
        )}
        {book.data && <NowStrip stages={book.data.now} />}
        <TaskList />
        {takes.unedited.length > 0 && <div id="take-queue" className="scroll-mt-4"><TakeQueue takes={takes.unedited} fresh={freshNames} canEdit={canEdit} /></div>}

        {/* needs you */}
        {(caughtUp || !onlyTakes) && <Card>
          <CardHeader>
            <CardTitle className="text-base">{d.needsYou}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            {caughtUp && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <CheckCircle2 className="size-4 text-ok" /> {d.caughtUp}
              </p>
            )}
            {toReview.length > 0 && (
              <div className="grid gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Eye className="size-4 text-primary" />
                  <span className="text-sm font-medium">
                    {d.toReviewCount(toReview.length)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    · {d.readyOf(ready.length, finished.length)}
                  </span>
                  <div className="ml-auto flex gap-2">
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/jobs?filter=review">{d.list}</Link>
                    </Button>
                    <Button size="sm" onClick={() => nav(`/jobs/${toReview[0].id}`)}>
                      <Eye /> {d.startReviewing}
                    </Button>
                  </div>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted" title={d.readyBarTitle(ready.length, finished.length)}>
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
              <AttentionRow icon={<PackageSearch className="size-4 text-warn" />} text={d.waitingForLink(needsLink.length)} action={d.addLinks} />
            )}
            {failed.length > 0 && (
              <AttentionRow icon={<AlertTriangle className="size-4 text-bad" />} text={d.failedCount(failed.length)} action={d.seeWhy} />
            )}
          </CardContent>
        </Card>}

        {/* now */}
        <div className="grid gap-4">
          <section className="grid min-w-0 gap-2">
            <h2 className="text-sm font-semibold">{d.now}</h2>
            {working[0] && <RunningCard job={working[0]} compact />}
            {!running.length && <p className="rounded-xl border px-4 py-3 text-sm text-muted-foreground">{d.idle}</p>}
            {(working.length > 1 || queued.length > 0) && (
              <Card className="gap-0 py-0">
                <p className="px-4 pt-2.5 pb-1 text-xs font-medium text-muted-foreground">{d.upNext}</p>
                <ol className="divide-y">
                  {working.slice(1).map((j) => (
                    <li key={j.id}>
                      <Link to={`/jobs/${j.id}`} className="flex items-center gap-3 px-4 py-2 text-sm hover:bg-accent/50">
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-run" />
                        <span className="min-w-0 flex-1 truncate">
                          {jobTitle(j)}{j.product_name && <span className="text-muted-foreground"> · {j.product_name}</span>}
                        </span>
                        <span className="text-xs text-muted-foreground">{stepLabel(j.step, t.common.running)}</span>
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
                        <span className="shrink-0 text-xs text-muted-foreground">{d.queuedAgo(timeAgo(j.created))}</span>
                      </Link>
                    </li>
                  ))}
                  {queued.length > 5 && (
                    <li>
                      <Link to="/jobs" className="block px-4 py-2 text-xs text-muted-foreground hover:bg-accent/50">
                        {d.moreInQueue(queued.length - 5)}
                      </Link>
                    </li>
                  )}
                </ol>
              </Card>
            )}
          </section>
        </div>

        <DayView book={book.data} error={book.isError ? book.error.message : undefined} choice={choice} onChoice={setChoice} />
        {book.data ? <ProductDayTable rows={book.data.products} /> : <p className="text-sm text-muted-foreground">{book.isError ? book.error.message : t.common.loading}</p>}

        <section className="grid gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">{d.edits}</h3>
          <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
            <Tile label={d.editsFinished} value={String(period.done)} />
            <Tile label={d.rawToFinal} value={period.rawSec ? `${fmtSec(period.rawSec)} → ${fmtSec(period.finalSec)}` : '–'} />
            <Tile label={d.cutOut} value={period.cutPct == null ? '–' : `${period.cutPct}%`} hint={d.cutOutHint} />
            <Tile label={d.timePerEdit} value={period.avgEditSec == null ? '–' : fmtSec(period.avgEditSec)} hint={d.timePerEditHint} />
          </div>
        </section>

        <div className="grid grid-cols-[minmax(0,1fr)]">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{d.whoPostedWhere}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              <PostRows title={d.perAccount} rows={up.accounts} />
              <PostRows title={d.perUploader} rows={up.uploaders} />
            </CardContent>
          </Card>
        </div>

        {/* recent */}
        <section className="grid gap-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{d.recentlyFinished}</h2>
            <Link to="/jobs" className="text-xs text-primary hover:underline">
              {d.allJobs}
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
            <p className="text-sm text-muted-foreground">{d.noFinishedYet}</p>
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

/** Posts per name: Shopee and TikTok side by side in one bar, numbers beside the name. */
function PostRows({ title, rows }: { title: string; rows: PostCount[] }) {
  const t = useT().dashboard
  const max = Math.max(1, ...rows.map((r) => r.shopee + r.tiktok))
  return (
    <div className="grid gap-1.5">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      {!rows.length && <p className="text-sm text-muted-foreground">{t.noPostsInRange}</p>}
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
