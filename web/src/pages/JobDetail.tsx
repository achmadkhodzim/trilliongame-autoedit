import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Circle, ExternalLink, Loader2, PackageSearch, RotateCcw, SlidersHorizontal, Square, Trash2, Upload, X } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AccountSelect } from '@/components/AccountSelect'
import { DownloadButton, NeedsAccount } from '@/components/DownloadButton'
import { EngineDot } from '@/components/EngineDot'
import { JobBar } from '@/components/JobBar'
import { ParagraphReview } from '@/components/ParagraphReview'
import { CoverTitleEditor } from '@/components/products/ProductParts'
import { ScrollRow } from '@/components/ScrollRow'
import { Page, PageHeader, StatusBadge, Thumb } from '@/components/common'
import { JobPosts } from '@/components/upload/JobPosts'
import { PostBox } from '@/components/upload/PostBox'
import { ProductSearch, type ProductHit } from '@/components/ProductSearch'
import { ResourceMonitor } from '@/components/ResourceMonitor'
import { StepList, useTimeline } from '@/components/jobActivity'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, fmtSec, jobTitle, stepLabel, STEPS, timeAgo, type Job, type Product, type Template } from '@/lib/api'
import { matchGuesses } from '@/lib/matchPicks'
import { fmtNumber, useT } from '@/lib/i18n'
import { TAG_COMFORT_PX, taglineFitPx } from '@/lib/coverFit'
import { useMe } from '@/lib/me'
import { readListOrder, reviewNeighbours } from '@/lib/reviewQueue'
import { aiNames, stepEngines, stepTool } from '@/lib/stepEngines'
import { cn } from '@/lib/utils'
import { useJobs } from '@/pages/Jobs'

/** A number with exactly `d` decimals, in the UI language (0.85 / 0,85). */
const dec = (n: number, d: number) => fmtNumber(n, { minimumFractionDigits: d, maximumFractionDigits: d })

export default function JobDetail() {
  const t = useT()
  const isOwner = useMe().data?.role === 'owner' // /api/system and deleting a job are owner only
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const nav = useNavigate()
  const loc = useLocation()
  // Back to where the job was opened from (a filtered list, the dashboard...); a job page
  // opened directly (bookmark, new tab) has no in-app history: go to Jobs. The router's history
  // index says so (a replace, e.g. switching tabs, keeps it; loc.key would change).
  const goBack = () => (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0 ? nav(-1) : nav('/jobs'))
  const { data: job, isLoading, error } = useQuery({
    queryKey: ['job', id],
    queryFn: () => api.get<Job>(`/api/jobs/${id}`),
    refetchInterval: (q) => (['running', 'queued'].includes(q.state.data?.status || '') ? 1500 : false),
  })
  const active = job && (job.status === 'running' || job.status === 'queued')
  const log = useQuery({
    queryKey: ['job-log', id],
    queryFn: () => api.get<string>(`/api/jobs/${id}/log`),
    enabled: !!job && job.status !== 'done',
    refetchInterval: active ? 2000 : false,
  })
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api.get<Template[]>('/api/templates') })
  const [tpl, setTpl] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [videoBox, setVideoBox] = useState<HTMLDivElement | null>(null)
  const mini = useMiniVideo(videoBox, id)
  const reviewQ = useReviewQueue(job)
  const [changeOpen, setChangeOpen] = useState(false)
  const urlTab = new URLSearchParams(loc.search).get('tab')
  // no tab asked for: a finished video opens on Edit review, anything else on Overview
  const [tab, setTab] = useState(urlTab || '')
  // a pop-up's "Open" can point at a tab (?tab=redo), also when this job is already open
  const openUrlTab = useEffectEvent((t: string) => {
    if (t !== tab) setTab(t)
  })
  useEffect(() => {
    if (urlTab) openUrlTab(urlTab)
  }, [urlTab, loc.key])
  // the tab is kept in the URL too: a reload, or coming back from the timeline page, opens it again
  const switchTab = (k: string) => {
    if (k === tab) return
    setTab(k)
    nav({ search: `?tab=${k}` }, { replace: true })
  }

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['job', id] })
    qc.invalidateQueries({ queryKey: ['jobs'] })
  }
  const pick = useMutation({
    mutationFn: (n: number) => api.patch<Job>(`/api/jobs/${id}`, { chosen_thumb: n }),
    onSuccess: refresh,
  })
  const rerun = useMutation({
    mutationFn: (from: string) => api.post<Job>(`/api/jobs/${id}/rerun`, { from_step: from, template: tpl ?? job?.template }),
    onSuccess: () => {
      toast.success(t.jobDetail.queuedAgain)
      refresh()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const [tagline, setTagline] = useState('')
  const coverTagline = job?.cover?.tagline
  useEffect(() => {
    if (coverTagline != null) setTagline(coverTagline)
  }, [coverTagline])
  const saveCover = useMutation({
    mutationFn: (b: { tagline: string | null; reset?: boolean }) => api.put<Job>(`/api/jobs/${id}/cover`, b),
    onSuccess: () => {
      toast.success(t.jobDetail.coverQueued)
      refresh()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const cancel = useMutation({ mutationFn: () => api.post(`/api/jobs/${id}/cancel`), onSuccess: refresh })
  const del = useMutation({
    mutationFn: (files: boolean) => api.del(`/api/jobs/${id}?files=${files}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['jobs'] })
      goBack()
    },
  })

  if (isLoading) return <PageHeader title={t.common.loading} />
  if (error || !job)
    return (
      <>
        <PageHeader title={t.jobDetail.notFound} />
        <Page>
          <Link to="/jobs" className="underline">{t.jobDetail.backToJobs}</Link>
        </Page>
      </>
    )

  const d = job.details
  const v = Math.floor(job.updated)
  const chosen = job.chosen_thumb ?? 0
  const stepIdx = STEPS.indexOf(job.step || '')
  const ai = aiNames(templates.data?.find((x) => x.name === job.template)?.overlay) // who answers the AI steps
  const canReview = job.status === 'done' && !!job.has_output
  const canChangeProduct = !!job.product_id && job.status !== 'needs_product' && !active
  const tabs = [
    { key: 'overview', label: t.stages.details, show: true, dot: job.status === 'failed' || job.status === 'needs_product' },
    { key: 'review', label: t.jobDetail.tabs.review, show: canReview, dot: false },
    { key: 'thumbnail', label: t.jobDetail.tabs.thumbnail, show: job.n_thumbs > 0, dot: false },
    { key: 'cover', label: t.jobDetail.tabs.cover, show: !!job.cover, dot: !!job.cover?.needs_review },
    { key: 'redo', label: t.jobDetail.tabs.redo, show: true, dot: false },
  ].filter((x) => x.show)
  const cur = tabs.some((x) => x.key === tab) ? tab : canReview ? 'review' : 'overview'

  return (
    <>
      <PageHeader title={jobTitle(job)} sub={`${job.video_id ? `${job.video_id} · ` : ''}${job.product_name || (job.status === 'needs_product' ? t.jobDetail.productLinkNeeded : t.jobDetail.matchingProduct)} · ${job.video_name}, ${timeAgo(job.created)}`}>
        <Button variant="ghost" size="icon" onClick={goBack} aria-label={t.common.back}>
          <ArrowLeft />
        </Button>
      </PageHeader>
      <Page className="grid grid-cols-[minmax(0,1fr)] gap-4 @3xl/main:grid-cols-[minmax(0,360px)_minmax(0,1fr)] @3xl/main:items-start">
        <JobBar job={job} prev={reviewQ.prev} next={reviewQ.next} left={reviewQ.left} tab={reviewQ.tab} onChangeProduct={canChangeProduct ? () => setChangeOpen(true) : undefined} />
        {canChangeProduct && (
          <Dialog open={changeOpen} onOpenChange={setChangeOpen}>
            <DialogContent>
              <DialogTitle className="sr-only">{t.stages.changeProduct}</DialogTitle>
              <ChangeProduct job={job} startOpen onCancel={() => setChangeOpen(false)} onDone={() => { setChangeOpen(false); refresh() }} />
            </DialogContent>
          </Dialog>
        )}
        {/* video */}
        <div className={cn('grid gap-3 @3xl/main:sticky @3xl/main:top-20', job.status === 'needs_product' && !job.has_output && 'hidden @3xl/main:grid')}>
          <div ref={setVideoBox} className={cn('relative mx-auto aspect-[9/16] w-full max-w-[360px] overflow-hidden rounded-xl border bg-black', mini.on && 'border-dashed bg-muted')}>
            {job.has_output ? (
              // scrolled away while playing (phones): the same video floats small in the corner
              <div className={mini.on
                ? 'fixed right-3 top-[calc(5.5rem+env(safe-area-inset-top))] z-40 aspect-[9/16] w-24 overflow-hidden rounded-lg border bg-black shadow-m3'
                : 'absolute inset-0'}>
                <video
                  key={v}
                  ref={videoRef}
                  src={`/api/jobs/${id}/video?v=${v}`}
                  poster={job.n_thumbs ? `/api/jobs/${id}/thumb/${chosen}?v=${v}` : undefined}
                  controls={!mini.on}
                  playsInline
                  preload="metadata"
                  className="size-full object-contain"
                  aria-label={mini.on ? t.jobDetail.cuts.mini : undefined}
                  onClick={mini.on ? (e) => { const el = e.currentTarget; if (el.paused) void el.play().catch(() => {}); else el.pause() } : undefined}
                />
                {mini.on && (
                  <button type="button" aria-label={t.jobDetail.cuts.miniClose} onClick={() => { videoRef.current?.pause(); mini.close() }}
                    className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white">
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
                {active ? <Loader2 className="size-8 animate-spin" /> : null}
                {active ? t.jobDetail.editing : t.jobDetail.noVideo}
              </div>
            )}
          </div>
          {job.has_output && (job.account_id ? <DownloadButton job={job} /> : <NeedsAccount className="text-center" />)}
          {job.status === 'done' && job.has_output && <ReviewBar job={job} />}
        </div>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <ScrollRow active={cur} className="-mx-1 bg-background/95 backdrop-blur @3xl/main:sticky @3xl/main:top-16 @3xl/main:z-20" innerClassName="px-1 py-1">
            {tabs.map((x) => (
              <button
                key={x.key}
                data-active={x.key === cur}
                onClick={() => switchTab(x.key)}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm',
                  x.key === cur ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {x.label}
                {x.dot && <span className="size-1.5 rounded-full bg-warn" />}
              </button>
            ))}
          </ScrollRow>

          {cur === 'overview' && (
            <>
              {job.status === 'needs_product' && <NeedsProduct job={job} onDone={refresh} />}
              <JobAccount job={job} canEdit={isOwner} onDone={refresh} />
              <Card>
                <CardHeader className="flex-row items-center justify-between gap-2">
                  <CardTitle className="text-base">{t.jobDetail.status}</CardTitle>
                  <StatusBadge job={job} />
                </CardHeader>
                <CardContent className="grid gap-3">
                  {active && <Progress value={job.progress * 100} />}
                  {active && (
                    <ol className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs @lg/main:grid-cols-3 @2xl/main:grid-cols-4">
                      {STEPS.map((s, i) => {
                        const done = i < Math.round(job.progress * STEPS.length) && s !== job.step
                        const cur = s === job.step
                        return (
                          <li key={s} className={cn('flex min-w-0 items-start gap-2', done ? 'text-foreground' : 'text-muted-foreground', cur && 'font-medium text-primary')}>
                            <EngineDot engines={stepEngines(s)} className="mt-1" />
                            <span className="grid min-w-0">
                              <span className="flex items-center gap-1">
                                {cur ? <Loader2 className="size-3 shrink-0 animate-spin" /> : done ? <CheckCircle2 className="size-3 shrink-0" /> : <Circle className="size-3 shrink-0" />}
                                <span className="truncate">{stepLabel(s)}</span>
                              </span>
                              <span className="truncate text-[11px] font-normal text-muted-foreground">{stepTool(s, ai, t)}</span>
                            </span>
                          </li>
                        )
                      })}
                    </ol>
                  )}
                  {isOwner && job.status === 'running' && <ResourceMonitor compact />}
                  {job.status === 'queued' && stepIdx < 0 && (
                    <p className="text-sm text-muted-foreground">{t.jobDetail.waitingGpu}</p>
                  )}
                  {!active && job.started && <StepTimings id={job.id} total={job.started && job.finished ? job.finished - job.started : null} />}
                  {job.error && job.status !== 'needs_product' && (
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-bad/10 p-3 text-xs text-bad">{job.error}</pre>
                  )}
                  {d && (
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm @2xl/main:grid-cols-4">
                      <Stat k={t.jobDetail.stat.length} v={`${fmtSec(d.trim?.duration_in)} → ${fmtSec(d.edl?.duration ?? d.render?.duration)}`} />
                      <Stat k={t.jobDetail.stat.cutOut} v={d.trim ? t.jobDetail.cutOutValue(fmtSec(d.trim.removed), d.trim.n_fillers_cut) : '–'} />
                      <Stat k={t.jobDetail.stat.zooms} v={d.edl ? t.jobDetail.zoomsValue(d.edl.zoomed, d.edl.segments) : '–'} />
                      <Stat k={t.jobDetail.stat.file} v={d.render ? `${d.render.size_mb} MB` : '–'} />
                    </dl>
                  )}
                  {d?.hook && (
                    <div className="rounded-md border p-3 text-sm">
                      <p className="mb-1 text-xs font-medium text-muted-foreground">{t.jobDetail.openingHook}</p>
                      {d.hook.hook ? (
                        <p>
                          “{d.hook.hook.text}” <span className="text-xs text-muted-foreground">{t.jobDetail.hookMeta(fmtSec(d.hook.hook.start), fmtSec(d.hook.hook.end), d.hook.hook.score == null ? '–' : dec(d.hook.hook.score, 2))}</span>
                        </p>
                      ) : (
                        <p className="text-muted-foreground">{t.jobDetail.noHook} {d.hook.note}</p>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
              {job.status === 'done' && <JobPosts jobId={job.id} productId={job.product_id ?? null} />}
              {job.status !== 'done' && log.data && (
                <details className="rounded-xl border p-3 text-xs" open={job.status === 'failed'}>
                  <summary className="cursor-pointer text-muted-foreground">{t.jobDetail.engineLog}</summary>
                  <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap text-muted-foreground">{log.data}</pre>
                </details>
              )}
              {d?.transcript && (
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium">{t.jobDetail.transcript}</span>
                  {d.transcript}…
                </p>
              )}
            </>
          )}
          {cur === 'review' && canReview && (
            <ParagraphReview key={job.id} job={job} videoRef={videoRef} next={!!reviewQ.next} onSaved={reviewQ.goNext} />
          )}
          {cur === 'thumbnail' && job.n_thumbs > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{t.jobDetail.tabs.thumbnail}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-3 gap-2">
                  {Array.from({ length: job.n_thumbs }).map((_, n) => (
                    <button
                      key={n}
                      onClick={() => pick.mutate(n)}
                      className={cn('relative overflow-hidden rounded-lg border-2', n === chosen ? 'border-primary' : 'border-transparent opacity-80 hover:opacity-100')}
                    >
                      <img src={`/api/jobs/${id}/thumb/${n}?v=${v}`} className="aspect-[9/16] w-full object-cover" alt={t.jobDetail.thumbAlt(n + 1)} />
                      {n === chosen && (
                        <span className="absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground">
                          <Check className="size-4" />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
                {job.status === 'done' && <MoreCovers id={job.id} onAdded={refresh} />}
              </CardContent>
            </Card>
          )}
          {cur === 'cover' && job.cover && (
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-2">
                <CardTitle className="text-base">{t.jobDetail.tabs.cover}</CardTitle>
                <div className="flex gap-1.5">
                  {job.cover.source === 'generated' && <Badge variant="outline">{t.jobDetail.generated}</Badge>}
                  {job.cover.needs_review && <Badge className="bg-warn/15 text-warn border-warn/30">{t.jobDetail.needsReview}</Badge>}
                </div>
              </CardHeader>
              <CardContent className="grid gap-3">
                {job.product_id ? (
                  <JobCoverTitle job={job} pid={job.product_id} busy={!!active} onQueued={refresh} />
                ) : (
                  <p className="text-sm">
                    <span className="text-xs text-muted-foreground">{t.jobDetail.coverTitle}</span>
                    <span className="font-medium">{job.cover.title || '–'}</span>
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Input
                    value={tagline}
                    onChange={(e) => setTagline(e.target.value)}
                    placeholder={t.jobDetail.tagline}
                    maxLength={120}
                    className="min-w-0 flex-1 basis-48"
                  />
                  <Button
                    disabled={!!active || saveCover.isPending || !tagline.trim() || tagline.trim() === job.cover.tagline}
                    onClick={() => saveCover.mutate({ tagline: tagline.trim() })}
                  >
                    {t.common.save}
                  </Button>
                  <Button variant="outline" disabled={!!active || saveCover.isPending} onClick={() => saveCover.mutate({ tagline: null, reset: true })}>
                    <RotateCcw /> {t.jobDetail.regenerate}
                  </Button>
                </div>
                {tagline.trim() && (() => {
                  const px = taglineFitPx(tagline)
                  return px !== null && px >= TAG_COMFORT_PX ? null : (
                    <p className="text-xs text-warn">
                      {px === null ? t.jobDetail.taglineTooLong : t.jobDetail.taglineSmall}
                    </p>
                  )
                })()}
              </CardContent>
            </Card>
          )}
          {cur === 'redo' && (
            <Card>
              <CardHeader className="flex flex-wrap items-center justify-between gap-3">
                <CardTitle className="text-base">{t.jobDetail.tabs.redo}</CardTitle>
                <Button size="sm" variant="outline" disabled={!!active} onClick={() => nav(`/jobs/${job.id}/timeline`, { state: { fromJob: true } })}>
                  <SlidersHorizontal /> {t.jobDetail.fixOnTimeline}
                </Button>
              </CardHeader>
              <CardContent className="grid gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={tpl ?? job.template} onValueChange={setTpl}>
                    <SelectTrigger className="w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(templates.data || []).map((x) => (
                        <SelectItem key={x.name} value={x.name}>{x.name === 'default' ? t.jobDetail.defaultStyle : x.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button disabled={!!active || rerun.isPending} onClick={() => rerun.mutate('edl')}>
                    <RotateCcw /> {t.jobDetail.rerenderWith}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t.jobDetail.rerenderHelp}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" disabled={!!active} onClick={() => rerun.mutate('transcribe')}>
                    {t.jobDetail.redoAll}
                  </Button>
                  {active && (
                    <Button variant="outline" size="sm" onClick={() => cancel.mutate()}>
                      <Square /> {t.jobDetail.stop}
                    </Button>
                  )}
                  {isOwner && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-bad"
                      disabled={!!active}
                      onClick={() => confirm(t.jobDetail.deleteAsk) && del.mutate(true)}
                    >
                      <Trash2 /> {t.common.delete}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </Page>
    </>
  )
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{k}</dt>
      <dd className="font-medium tabular-nums">{v}</dd>
    </div>
  )
}

/** On a phone the video scrolls away above the review: once it has played and is mostly out
 * of sight, `on` says to float it small in a corner. `close` stops that until the next play. */
function useMiniVideo(box: HTMLDivElement | null, jobId: string | undefined) {
  const [away, setAway] = useState(false)
  const [played, setPlayed] = useState(false)
  useEffect(() => setPlayed(false), [jobId])
  useEffect(() => {
    if (!box) return
    const io = new IntersectionObserver(([e]) => setAway(e.intersectionRatio < 0.3), { threshold: [0, 0.3, 1], rootMargin: '-80px 0px 0px 0px' })
    io.observe(box)
    const onPlay = () => setPlayed(true)
    box.addEventListener('play', onPlay, true)
    return () => {
      io.disconnect()
      box.removeEventListener('play', onPlay, true)
    }
  }, [box])
  return { on: away && played, close: () => setPlayed(false) }
}

function NeedsProduct({ job, onDone }: { job: Job; onDone: () => void }) {
  const t = useT()
  const [link, setLink] = useState('')
  const m = job.match_info
  const g = m?.guess
  const query = g?.name || g?.search || ''
  const all = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/api/products'), staleTime: 30000 })
  const guesses = matchGuesses(m, all.data ?? [])
  const save = useMutation({
    mutationFn: (product: string) => api.post<Job>(`/api/jobs/${job.id}/product`, { product }),
    onSuccess: (j) => {
      toast.success(t.jobDetail.productSet(j.product_name ?? ''))
      setLink('')
      onDone()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  return (
    <Card className="border-warn/40 bg-warn/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <PackageSearch className="size-4 text-warn" /> {t.jobDetail.notInLibrary}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex gap-3">
          {job.product_seen && (
            <img
              src={`/api/jobs/${job.id}/product-seen?v=${Math.floor(job.updated)}`}
              alt={t.jobDetail.productSeenAlt}
              className="h-36 w-28 shrink-0 rounded-md border bg-black object-contain"
            />
          )}
          <div className="grid min-w-0 content-start gap-1.5 text-sm">
            <p className="text-xs text-muted-foreground">
              {job.product_seen ? (g?.name ? t.jobDetail.seenNamed : t.jobDetail.seen) : g?.name ? t.jobDetail.notSeenNamed : t.jobDetail.notSeen}
            </p>
            {g?.name ? <p className="text-base font-semibold">{g.name}</p> : <p className="text-muted-foreground">{t.jobDetail.nameUnclear}</p>}
            {query && (
              <a href={`https://shopee.co.id/search?keyword=${encodeURIComponent(query)}`} target="_blank" rel="noreferrer" className="inline-flex w-fit items-center gap-1 text-xs text-primary hover:underline">
                <ExternalLink className="size-3" /> {t.jobDetail.searchOnShopee(query)}
              </a>
            )}
          </div>
        </div>
        {guesses.length > 0 && (
          <div className="grid gap-1.5">
            <p className="text-xs text-muted-foreground">{t.matchPicks.title}</p>
            {guesses.map((g) => (
              <Button key={g.id} type="button" variant="outline" className="h-auto min-h-11 justify-start py-2 text-left whitespace-normal" disabled={save.isPending} onClick={() => save.mutate(g.id)}>
                <span className="grid">
                  <span>{g.name}</span>
                  {g.by.length > 0 && <span className="text-xs font-normal text-muted-foreground">{g.by.map((k) => t.matchPicks.by[k]).join(' · ')}</span>}
                </span>
              </Button>
            ))}
          </div>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (link.trim()) save.mutate(link.trim())
          }}
        >
          <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder={t.jobDetail.pasteShopee} inputMode="url" />
          <Button type="submit" disabled={!link.trim() || save.isPending}>
            {save.isPending ? <Loader2 className="animate-spin" /> : null}
            {save.isPending ? t.jobDetail.readingLink : t.jobDetail.continueEdit}
          </Button>
        </form>
        <div className="grid gap-1.5">
          <p className="text-xs text-muted-foreground">{t.jobDetail.orInLibrary}</p>
          <ProductSearch onPick={(p) => save.mutate(p.id)} disabled={save.isPending} />
        </div>
      </CardContent>
    </Card>
  )
}

/** A finished edit with the wrong product: pick the right one; captions, video and cover
 * are redone with it (the cut, hook and redo-note fixes stay). */
/** The video's account. The owner can change it; the server refuses once it has upload reports. */
function JobAccount({ job, canEdit, onDone }: { job: Job; canEdit: boolean; onDone: () => void }) {
  const t = useT()
  const save = useMutation({
    mutationFn: (account_id: string) => api.put<Job>(`/api/jobs/${job.id}/account`, { account_id }),
    onSuccess: (j) => {
      toast.success(t.jobDetail.accountSet(j.account_name ?? j.account_id ?? ''))
      onDone()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  return (
    <Card>
      <CardContent className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">{t.jobDetail.account}</p>
          <p className="truncate text-sm font-medium">{job.account_name ?? t.jobDetail.noAccount}</p>
        </div>
        {canEdit && (
          <div className="flex w-44 shrink-0 items-center gap-2">
            {save.isPending && <Loader2 className="size-4 shrink-0 animate-spin" />}
            <AccountSelect value={job.account_id ?? ''} onChange={(a) => a !== job.account_id && save.mutate(a)} disabled={save.isPending} />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function ChangeProduct({ job, onDone, startOpen = false, onCancel }: { job: Job; onDone: () => void; startOpen?: boolean; onCancel?: () => void }) {
  const t = useT()
  const [open, setOpen] = useState(startOpen)
  const [pick, setPick] = useState<ProductHit | null>(null)
  const busy = job.status === 'running' || job.status === 'queued'
  const save = useMutation({
    mutationFn: (product: string) => api.post<Job>(`/api/jobs/${job.id}/change-product`, { product }),
    onSuccess: (j) => {
      toast.success(t.jobDetail.productChanged(j.product_name ?? ''))
      setOpen(false)
      setPick(null)
      onDone()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  return (
    <Card className={cn(startOpen && 'border-0 bg-transparent py-0 shadow-none')}>
      <CardContent className={cn('grid grid-cols-[minmax(0,1fr)] gap-3', startOpen && 'px-0')}>
        <div className="flex items-center gap-3">
          <Thumb src={job.product_id ? `/api/products/${job.product_id}/photo` : null} className="size-12 shrink-0 rounded-md" />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">{t.jobDetail.product}</p>
            <p className="truncate text-sm font-medium">{job.product_name || '–'}</p>
          </div>
          {!open && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setOpen(true)}>
              {t.jobDetail.wrongProduct}
            </Button>
          )}
        </div>
        {open && !pick && (
          <div className="grid gap-2">
            <ProductSearch onPick={setPick} exclude={job.product_id ? [job.product_id] : []} placeholder={t.jobDetail.searchRight} autoFocus />
            <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => (onCancel ? onCancel() : setOpen(false))}>
              {t.common.cancel}
            </Button>
          </div>
        )}
        {pick && (
          <div className="grid gap-2 rounded-md border border-primary/40 bg-primary/5 p-3 text-sm">
            <p>
              {t.jobDetail.switchBefore}
              <span className="font-medium">{pick.name}</span>
              {t.jobDetail.switchAfter}
            </p>
            <div className="flex gap-2">
              <Button size="sm" disabled={save.isPending || busy} onClick={() => save.mutate(pick.id)}>
                {save.isPending && <Loader2 className="animate-spin" />} {t.jobDetail.switchProduct}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPick(null)}>
                {t.jobDetail.pickAnother}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** Collapsed per-step timings of the last run (loaded when opened). */
function StepTimings({ id, total }: { id: string; total: number | null }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const tl = useTimeline(id, false, open)
  return (
    <details className="rounded-md border px-3 py-2 text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-xs text-muted-foreground">
        {total ? t.jobDetail.stepTimingsTotal(fmtSec(total)) : t.jobDetail.stepTimings}
      </summary>
      <div className="mt-2 grid gap-2">
        {tl.isLoading && <p className="text-xs text-muted-foreground">{t.jobDetail.loadingSteps}</p>}
        {tl.data && (tl.data.steps.length ? <StepList steps={tl.data.steps} /> : <p className="text-xs text-muted-foreground">{t.jobDetail.noStepLog}</p>)}
        {tl.data?.log && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">{tl.data.truncated ? t.jobDetail.fullLogTruncated(400) : t.jobDetail.fullLog}</summary>
            <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap text-muted-foreground">{tl.data.log}</pre>
          </details>
        )}
      </div>
    </details>
  )
}

/** Prev / next for this edit: the Edit list's last picked tab in its on-screen order, or the edits
 *  waiting for review (oldest first) when the list was not opened in this browser tab. */
function useReviewQueue(job: Job | undefined) {
  const nav = useNavigate()
  const all = useJobs()
  const [list] = useState(readListOrder)
  const { prev, next, left } = job ? reviewNeighbours(all.data || [], job, list) : { prev: undefined, next: undefined, left: 0 }
  const goNext = () => {
    if (next) nav(`/jobs/${next.id}`, { replace: true })
  }
  return { prev, next, left, tab: list?.filter, goNext }
}

function ReviewBar({ job }: { job: Job }) {
  const t = useT()
  const qc = useQueryClient()
  const { next, left, goNext } = useReviewQueue(job)
  const mark = useMutation({
    mutationFn: ({ ready }: { ready: boolean; stay?: boolean }) => api.post<Job>(`/api/jobs/${job.id}/ready`, { ready }),
    onSuccess: (j, { ready, stay }) => {
      qc.setQueryData(['job', job.id], (old: Job | undefined) => (old ? { ...old, ready: j.ready } : old))
      qc.invalidateQueries({ queryKey: ['jobs'] })
      qc.invalidateQueries({ queryKey: ['upload'] })
      if (!ready) return
      toast.success(t.jobDetail.readyToast(jobTitle(job)), {
        action: { label: t.common.undo, onClick: () => api.post(`/api/jobs/${job.id}/ready`, { ready: false }).then(() => qc.invalidateQueries()) },
      })
      if (!stay) goNext()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  if (job.ready)
    return (
      <div className="grid gap-2 rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm">
        <p className="flex items-center gap-2 font-medium text-primary">
          <Upload className="size-4" /> {t.common.readyToUpload}
          <button className="ml-auto text-xs font-normal text-muted-foreground underline" onClick={() => mark.mutate({ ready: false })} disabled={mark.isPending}>
            {t.common.undo}
          </button>
        </p>
        <PostBox job={job} />
        <Button variant="secondary" size="sm" disabled={!next} onClick={goNext}>
          {next ? <>{t.jobDetail.nextToReview(left)} <ArrowRight /></> : t.jobDetail.nothingLeft}
        </Button>
      </div>
    )
  return (
    <div className="grid gap-2 rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">
        {t.jobDetail.happyAsk} {left > 0 ? t.jobDetail.moreAfter(left) : t.jobDetail.lastOne}
      </p>
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Button className="h-11 md:h-10" onClick={() => mark.mutate({ ready: true })} disabled={mark.isPending}>
          {mark.isPending ? <Loader2 className="animate-spin" /> : <Check />}
          {next ? t.jobDetail.readyNext : t.jobDetail.markReady}
        </Button>
        <Button variant="outline" className="h-11 md:h-10" disabled={!next} onClick={goNext} title={t.jobDetail.skipHint}>
          {t.jobDetail.skip} <ArrowRight />
        </Button>
      </div>
      {next && (
        <Button variant="outline" className="h-11 md:h-10" onClick={() => mark.mutate({ ready: true, stay: true })} disabled={mark.isPending}>
          {t.jobDetail.readyPostNow}
        </Button>
      )}
    </div>
  )
}

/** The cover title on a video's page. It is the product's (every video of the product uses it),
 *  so the page says so; saving here re-renders only this video's cover. */
function JobCoverTitle({ job, pid, busy, onQueued }: { job: Job; pid: string; busy: boolean; onQueued: () => void }) {
  const t = useT()
  const { data: products } = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/api/products') })
  const { data: videos = [] } = useJobs(pid, undefined, 'all') // the title is shared by the videos of every account of mine, not the active one
  const p = products?.find((x) => x.id === pid)
  const shown = job.cover?.title
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">{t.jobDetail.sharedTitle(videos.length)}</p>
        <Button asChild size="sm" variant="outline" className="shrink-0">
          <Link to={`/products/${pid}`}>
            <PackageSearch /> {t.jobDetail.openProduct}
          </Link>
        </Button>
      </div>
      {p ? (
        <CoverTitleEditor p={p} job={{ id: job.id, busy, onQueued }} />
      ) : products ? (
        <p className="text-sm">
          <span className="text-xs text-muted-foreground">{t.jobDetail.coverTitle}</span>
          <span className="font-medium">{shown || '–'}</span>
        </p>
      ) : (
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
      )}
      {p && shown && shown !== (p.cover_title || p.name) && (
        <p className="text-xs text-muted-foreground">{t.jobDetail.onCoverNow(shown)}</p>
      )}
    </div>
  )
}

type MoreCoversState = { state: 'idle' | 'making' | 'done' | 'failed'; added: number | null; total: number | null; error: string | null }

/** "Find other covers": the engine adds covers from moments not offered yet, in the background. */
function MoreCovers({ id, onAdded }: { id: string; onAdded: () => void }) {
  const t = useT()
  const qc = useQueryClient()
  const key = ['covers-more', id]
  const st = useQuery({
    queryKey: key,
    queryFn: () => api.get<MoreCoversState>(`/api/jobs/${id}/covers/more`),
    refetchInterval: (q) => (q.state.data?.state === 'making' ? 1500 : false),
  })
  const start = useMutation({
    mutationFn: () => api.post<MoreCoversState>(`/api/jobs/${id}/covers/more`),
    onSuccess: (s) => qc.setQueryData(key, s),
    onError: (e) => toast.error((e as Error).message),
  })
  const state = st.data?.state
  // tell the outcome once, when a search this page started (or saw running) ends
  const seenMaking = useRef(false)
  const ended = useEffectEvent((s: MoreCoversState) => {
    if (s.state === 'failed') toast.error(s.error || t.jobDetail.noMoreCovers)
    else if (s.added) {
      toast.success(t.jobDetail.moreCoversAdded(s.added))
      onAdded()
    } else toast(t.jobDetail.noMoreCovers)
  })
  useEffect(() => {
    if (state === 'making') seenMaking.current = true
    else if (seenMaking.current && st.data) {
      seenMaking.current = false
      ended(st.data)
    }
  }, [state, st.data])
  const making = state === 'making' || start.isPending
  return (
    <div className="mt-3 grid gap-1.5">
      <Button variant="outline" className="justify-self-start" disabled={making} onClick={() => start.mutate()}>
        {making ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
        {making ? t.jobDetail.findingCovers : t.jobDetail.moreCovers}
      </Button>
      <p className="text-xs text-muted-foreground">{t.jobDetail.moreCoversHint}</p>
    </div>
  )
}
