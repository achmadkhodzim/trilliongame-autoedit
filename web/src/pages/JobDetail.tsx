import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Circle, ExternalLink, Loader2, PackageSearch, RotateCcw, Square, Trash2, Upload } from 'lucide-react'
import { useEffect, useEffectEvent, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AccountSelect } from '@/components/AccountSelect'
import { DownloadButton, NeedsAccount } from '@/components/DownloadButton'
import { ScrollRow } from '@/components/ScrollRow'
import { Page, PageHeader, StatusBadge, Thumb } from '@/components/common'
import { ProductSearch, type ProductHit } from '@/components/ProductSearch'
import { ResourceMonitor } from '@/components/ResourceMonitor'
import { StepList, useTimeline } from '@/components/jobActivity'
import { RedoNote } from '@/components/RedoNote'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, fmtSec, jobTitle, STEP_LABEL, STEPS, timeAgo, type CutReview, type Job, type Template } from '@/lib/api'
import { TAG_COMFORT_PX, taglineFitPx } from '@/lib/coverFit'
import { useMe } from '@/lib/me'
import { cn } from '@/lib/utils'
import { useJobs } from '@/pages/Jobs'

export default function JobDetail() {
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
  const urlTab = new URLSearchParams(loc.search).get('tab')
  const [tab, setTab] = useState(urlTab || 'overview')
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
    nav({ search: k === 'overview' ? '' : `?tab=${k}` }, { replace: true })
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
      toast.success('Queued again')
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
      toast.success('Cover queued')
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

  if (isLoading) return <PageHeader title="Loading…" />
  if (error || !job)
    return (
      <>
        <PageHeader title="Not found" />
        <Page>
          <Link to="/jobs" className="underline">Back to jobs</Link>
        </Page>
      </>
    )

  const d = job.details
  const v = Math.floor(job.updated)
  const chosen = job.chosen_thumb ?? 0
  const stepIdx = STEPS.indexOf(job.step || '')
  const tabs = [
    { key: 'overview', label: 'Overview', show: true, dot: job.status === 'failed' || job.status === 'needs_product' },
    { key: 'review', label: 'Edit review', show: !!job.review, dot: false },
    { key: 'thumbnail', label: 'Thumbnail', show: job.n_thumbs > 0, dot: false },
    { key: 'cover', label: 'Cover', show: !!job.cover, dot: !!job.cover?.needs_review },
    { key: 'redo', label: 'Redo', show: true, dot: false },
  ].filter((t) => t.show)
  const cur = tabs.some((t) => t.key === tab) ? tab : 'overview'

  return (
    <>
      <PageHeader title={jobTitle(job)} sub={`${job.video_id ? `${job.video_id} · ` : ''}${job.product_name || (job.status === 'needs_product' ? 'Product link needed' : 'Matching product…')} · ${job.video_name}, ${timeAgo(job.created)}`}>
        <Button variant="ghost" size="icon" onClick={goBack} aria-label="Back">
          <ArrowLeft />
        </Button>
      </PageHeader>
      <Page className="grid grid-cols-[minmax(0,1fr)] gap-4 @3xl/main:grid-cols-[minmax(0,360px)_minmax(0,1fr)] @3xl/main:items-start">
        {/* video */}
        <div className={cn('grid gap-3 @3xl/main:sticky @3xl/main:top-20', job.status === 'needs_product' && !job.has_output && 'hidden @3xl/main:grid')}>
          <div className="relative mx-auto aspect-[9/16] w-full max-w-[360px] overflow-hidden rounded-xl border bg-black">
            {job.has_output ? (
              <video
                key={v}
                src={`/api/jobs/${id}/video?v=${v}`}
                poster={job.n_thumbs ? `/api/jobs/${id}/thumb/${chosen}?v=${v}` : undefined}
                controls
                playsInline
                preload="metadata"
                className="size-full object-contain"
              />
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
                {active ? <Loader2 className="size-8 animate-spin" /> : null}
                {active ? 'Editing…' : 'No video yet'}
              </div>
            )}
          </div>
          {job.has_output && (job.account_id ? <DownloadButton job={job} /> : <NeedsAccount className="text-center" />)}
          {job.status === 'done' && job.has_output && <ReviewBar job={job} />}
        </div>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <ScrollRow active={cur} className="-mx-1 bg-background/95 backdrop-blur @3xl/main:sticky @3xl/main:top-16 @3xl/main:z-20" innerClassName="px-1 py-1">
            {tabs.map((t) => (
              <button
                key={t.key}
                data-active={t.key === cur}
                onClick={() => switchTab(t.key)}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm',
                  t.key === cur ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t.label}
                {t.dot && <span className="size-1.5 rounded-full bg-amber-400" />}
              </button>
            ))}
          </ScrollRow>

          {cur === 'overview' && (
            <>
              {job.status === 'needs_product' && <NeedsProduct job={job} onDone={refresh} />}
              {job.status !== 'needs_product' && job.product_id && !active && <ChangeProduct job={job} onDone={refresh} />}
              <JobAccount job={job} canEdit={isOwner} onDone={refresh} />
              <Card>
                <CardHeader className="flex-row items-center justify-between gap-2">
                  <CardTitle className="text-base">Status</CardTitle>
                  <StatusBadge job={job} />
                </CardHeader>
                <CardContent className="grid gap-3">
                  {active && <Progress value={job.progress * 100} />}
                  {active && (
                    <ol className="grid grid-cols-3 gap-x-3 gap-y-1.5 text-xs @2xl/main:grid-cols-5">
                      {STEPS.map((s, i) => {
                        const done = i < Math.round(job.progress * STEPS.length) && s !== job.step
                        const cur = s === job.step
                        return (
                          <li key={s} className={cn('flex items-center gap-1', done ? 'text-foreground' : 'text-muted-foreground', cur && 'text-primary')}>
                            {cur ? <Loader2 className="size-3 animate-spin" /> : done ? <CheckCircle2 className="size-3" /> : <Circle className="size-3" />}
                            {STEP_LABEL[s]}
                          </li>
                        )
                      })}
                    </ol>
                  )}
                  {isOwner && job.status === 'running' && <ResourceMonitor compact />}
                  {job.status === 'queued' && stepIdx < 0 && (
                    <p className="text-sm text-muted-foreground">Waiting for the GPU (one edit at a time).</p>
                  )}
                  {!active && job.started && <StepTimings id={job.id} total={job.started && job.finished ? job.finished - job.started : null} />}
                  {job.error && job.status !== 'needs_product' && (
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-bad/10 p-3 text-xs text-bad">{job.error}</pre>
                  )}
                  {d && (
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm @2xl/main:grid-cols-4">
                      <Stat k="Length" v={`${fmtSec(d.trim?.duration_in)} → ${fmtSec(d.edl?.duration ?? d.render?.duration)}`} />
                      <Stat k="Cut out" v={d.trim ? `${fmtSec(d.trim.removed)}, ${d.trim.n_fillers_cut} fillers` : '–'} />
                      <Stat k="Zooms" v={d.edl ? `${d.edl.zoomed} of ${d.edl.segments}` : '–'} />
                      <Stat k="File" v={d.render ? `${d.render.size_mb} MB` : '–'} />
                    </dl>
                  )}
                  {d?.hook && (
                    <div className="rounded-md border p-3 text-sm">
                      <p className="mb-1 text-xs font-medium text-muted-foreground">Opening hook</p>
                      {d.hook.hook ? (
                        <p>
                          “{d.hook.hook.text}” <span className="text-xs text-muted-foreground">({fmtSec(d.hook.hook.start)}–{fmtSec(d.hook.hook.end)}, score {d.hook.hook.score?.toFixed(2)})</span>
                        </p>
                      ) : (
                        <p className="text-muted-foreground">No hook used. {d.hook.note}</p>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
              {job.status !== 'done' && log.data && (
                <details className="rounded-xl border p-3 text-xs" open={job.status === 'failed'}>
                  <summary className="cursor-pointer text-muted-foreground">Engine log</summary>
                  <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap text-muted-foreground">{log.data}</pre>
                </details>
              )}
              {d?.transcript && (
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium">Transcript: </span>
                  {d.transcript}…
                </p>
              )}
            </>
          )}
          {cur === 'review' && job.review && <ReviewCard r={job.review} />}
          {cur === 'thumbnail' && job.n_thumbs > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Thumbnail</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-3 gap-2">
                  {Array.from({ length: job.n_thumbs }).map((_, n) => (
                    <button
                      key={n}
                      onClick={() => pick.mutate(n)}
                      className={cn('relative overflow-hidden rounded-lg border-2', n === chosen ? 'border-primary' : 'border-transparent opacity-80 hover:opacity-100')}
                    >
                      <img src={`/api/jobs/${id}/thumb/${n}?v=${v}`} className="aspect-[9/16] w-full object-cover" alt={`Thumbnail ${n + 1}`} />
                      {n === chosen && (
                        <span className="absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground">
                          <Check className="size-4" />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
          {cur === 'cover' && job.cover && (
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-2">
                <CardTitle className="text-base">Cover</CardTitle>
                <div className="flex gap-1.5">
                  {job.cover.source === 'generated' && <Badge variant="outline">generated</Badge>}
                  {job.cover.needs_review && <Badge className="bg-amber-500/15 text-amber-300 border-amber-500/30">Needs review</Badge>}
                </div>
              </CardHeader>
              <CardContent className="grid gap-3">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <p>
                    <span className="text-xs text-muted-foreground">Title: </span>
                    <span className="font-medium">{job.cover.title || '–'}</span>
                  </p>
                  {job.product_id && (
                    <Link to="/products" className="shrink-0 text-xs underline">Edit in Products</Link>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Input
                    value={tagline}
                    onChange={(e) => setTagline(e.target.value)}
                    placeholder="Tagline"
                    maxLength={120}
                    className="min-w-0 flex-1 basis-48"
                  />
                  <Button
                    disabled={!!active || saveCover.isPending || !tagline.trim() || tagline.trim() === job.cover.tagline}
                    onClick={() => saveCover.mutate({ tagline: tagline.trim() })}
                  >
                    Save
                  </Button>
                  <Button variant="outline" disabled={!!active || saveCover.isPending} onClick={() => saveCover.mutate({ tagline: null, reset: true })}>
                    <RotateCcw /> Regenerate
                  </Button>
                </div>
                {tagline.trim() && (() => {
                  const px = taglineFitPx(tagline)
                  return px !== null && px >= TAG_COMFORT_PX ? null : (
                    <p className="text-xs text-amber-300">
                      {px === null ? 'Too long for one line on the cover: shorten it.' : 'Fits one line only with small letters: a shorter tagline reads better.'}
                    </p>
                  )
                })()}
              </CardContent>
            </Card>
          )}
          {cur === 'redo' && <RedoNote key={job.id} job={job} />}
          {cur === 'redo' && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Redo</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={tpl ?? job.template} onValueChange={setTpl}>
                    <SelectTrigger className="w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(templates.data || []).map((t) => (
                        <SelectItem key={t.name} value={t.name}>{t.name === 'default' ? 'Default' : t.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button disabled={!!active || rerun.isPending} onClick={() => rerun.mutate('edl')}>
                    <RotateCcw /> Re-render with style
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Re-render keeps the transcript and product detection and only redoes cuts, captions and export (fast).
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" disabled={!!active} onClick={() => rerun.mutate('transcribe')}>
                    Redo everything
                  </Button>
                  {active && (
                    <Button variant="outline" size="sm" onClick={() => cancel.mutate()}>
                      <Square /> Stop
                    </Button>
                  )}
                  {isOwner && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-bad"
                      disabled={!!active}
                      onClick={() => confirm('Delete this edit and its output files?') && del.mutate(true)}
                    >
                      <Trash2 /> Delete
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

const KIND_LABEL: Record<string, string> = {
  dangling: 'dangling words',
  wrong_take: 'wrong take',
  repeat: 'repeat',
  nonsense: "doesn't make sense",
  clipped: 'clipped word',
  missing: 'word lost at a cut',
  split: 'word split by a cut',
}

function ReviewCard({ r }: { r: CutReview }) {
  const delta = r.kept_after - r.kept_before
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-2">
        <CardTitle className="text-base">Edit review</CardTitle>
        <div className="flex gap-1.5">
          {r.status === 'skipped' && <Badge className="bg-amber-500/15 text-amber-300 border-amber-500/30">Skipped</Badge>}
          {r.status === 'disabled' && <Badge variant="outline">Off</Badge>}
          {r.status === 'ok' && <Badge variant="outline">{r.applied.length ? `${r.applied.length} fixed` : 'Clean'}</Badge>}
        </div>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        {r.status === 'ok' && !r.applied.length && <p className="text-muted-foreground">Listened back to every cut: nothing to fix.</p>}
        {r.applied.length > 0 && (
          <ul className="grid gap-1.5">
            {r.applied.map((a, i) => (
              <li key={i}>
                <span className="font-medium">{a.action === 'removed' ? 'Removed' : 'Adjusted'}</span>{' '}
                “{a.text}” <span className="text-muted-foreground">— {KIND_LABEL[a.kind] ?? a.kind}{a.reason ? `: ${a.reason}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
        {r.status === 'ok' && r.applied.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Kept {fmtSec(r.kept_before)} → {fmtSec(r.kept_after)} ({delta >= 0 ? '+' : ''}{delta.toFixed(1)}s; removed {r.removed_sec.toFixed(1)}s, added back {r.added_sec.toFixed(1)}s)
          </p>
        )}
        {r.unfixed.length > 0 && (
          <div className="text-xs text-muted-foreground">
            <p className="font-medium">Heard but not changed</p>
            <ul>
              {r.unfixed.map((u, i) => (
                <li key={i}>“{u.text}” — {KIND_LABEL[u.kind] ?? u.kind}{u.reason ? `, ${u.reason}` : ''}</li>
              ))}
            </ul>
          </div>
        )}
        {r.rejected.length > 0 && (
          <details className="text-xs text-muted-foreground">
            <summary>{r.rejected.length} suggestion{r.rejected.length > 1 ? 's' : ''} ignored by the safety rules</summary>
            <ul className="mt-1">
              {r.rejected.map((x, i) => (
                <li key={i}>“{x.text}” — {x.reason}</li>
              ))}
            </ul>
          </details>
        )}
        {r.note && <p className="text-xs text-muted-foreground">{r.note}</p>}
      </CardContent>
    </Card>
  )
}

function NeedsProduct({ job, onDone }: { job: Job; onDone: () => void }) {
  const [link, setLink] = useState('')
  const m = job.match_info
  const g = m?.guess
  const query = g?.name || g?.search || ''
  const closest = m?.scores?.length ? Math.max(...m.scores) : null
  const save = useMutation({
    mutationFn: (product: string) => api.post<Job>(`/api/jobs/${job.id}/product`, { product }),
    onSuccess: (j) => {
      toast.success(`Product set: ${j.product_name}. The edit continues.`)
      setLink('')
      onDone()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  return (
    <Card className="border-amber-500/40 bg-amber-500/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <PackageSearch className="size-4 text-amber-400" /> Product not found in your library
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex gap-3">
          {job.product_seen && (
            <img
              src={`/api/jobs/${job.id}/product-seen?v=${Math.floor(job.updated)}`}
              alt="Product seen in the video"
              className="h-36 w-28 shrink-0 rounded-md border bg-black object-contain"
            />
          )}
          <div className="grid min-w-0 content-start gap-1.5 text-sm">
            <p className="text-xs text-muted-foreground">{job.product_seen ? 'Seen in the video' : 'No product was clearly visible'}{g?.name ? ', and the speaker calls it' : ''}</p>
            {g?.name ? <p className="text-base font-semibold">{g.name}</p> : <p className="text-muted-foreground">The name wasn't clear from the speech.</p>}
            {query && (
              <a href={`https://shopee.co.id/search?keyword=${encodeURIComponent(query)}`} target="_blank" rel="noreferrer" className="inline-flex w-fit items-center gap-1 text-xs text-primary hover:underline">
                <ExternalLink className="size-3" /> Search "{query}" on Shopee
              </a>
            )}
            {m?.name && closest !== null && (
              <p className="text-xs text-muted-foreground">
                Closest in your library: {m.name} ({Math.round(closest * 100)}% match, too low to be sure)
              </p>
            )}
          </div>
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (link.trim()) save.mutate(link.trim())
          }}
        >
          <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste the Shopee link…" inputMode="url" />
          <Button type="submit" disabled={!link.trim() || save.isPending}>
            {save.isPending ? <Loader2 className="animate-spin" /> : null}
            {save.isPending ? 'Reading link…' : 'Continue edit'}
          </Button>
        </form>
        <div className="grid gap-1.5">
          <p className="text-xs text-muted-foreground">Or it's a product already in your library:</p>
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
  const save = useMutation({
    mutationFn: (account_id: string) => api.put<Job>(`/api/jobs/${job.id}/account`, { account_id }),
    onSuccess: (j) => {
      toast.success(`Account set to ${j.account_name ?? j.account_id}`)
      onDone()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  return (
    <Card>
      <CardContent className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">Account</p>
          <p className="truncate text-sm font-medium">{job.account_name ?? 'No account'}</p>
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

function ChangeProduct({ job, onDone }: { job: Job; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState<ProductHit | null>(null)
  const busy = job.status === 'running' || job.status === 'queued'
  const save = useMutation({
    mutationFn: (product: string) => api.post<Job>(`/api/jobs/${job.id}/change-product`, { product }),
    onSuccess: (j) => {
      toast.success(`Product changed to ${j.product_name}. Redoing captions, video and cover.`)
      setOpen(false)
      setPick(null)
      onDone()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  return (
    <Card>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <div className="flex items-center gap-3">
          <Thumb src={job.product_id ? `/api/products/${job.product_id}/photo` : null} className="size-12 shrink-0 rounded-md" />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">Product</p>
            <p className="truncate text-sm font-medium">{job.product_name || '–'}</p>
          </div>
          {!open && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setOpen(true)}>
              Wrong product?
            </Button>
          )}
        </div>
        {open && !pick && (
          <div className="grid gap-2">
            <ProductSearch onPick={setPick} exclude={job.product_id ? [job.product_id] : []} placeholder="Search the right product…" autoFocus />
            <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        )}
        {pick && (
          <div className="grid gap-2 rounded-md border border-primary/40 bg-primary/5 p-3 text-sm">
            <p>
              Switch to <span className="font-medium">{pick.name}</span>? The captions, video and cover are made again with it (about 15 seconds). The cut, hook and your fixes stay.
            </p>
            <div className="flex gap-2">
              <Button size="sm" disabled={save.isPending || busy} onClick={() => save.mutate(pick.id)}>
                {save.isPending && <Loader2 className="animate-spin" />} Switch product
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPick(null)}>
                Pick another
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
  const [open, setOpen] = useState(false)
  const tl = useTimeline(id, false, open)
  return (
    <details className="rounded-md border px-3 py-2 text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-xs text-muted-foreground">
        Step timings{total ? ` · ${fmtSec(total)} in total` : ''}
      </summary>
      <div className="mt-2 grid gap-2">
        {tl.isLoading && <p className="text-xs text-muted-foreground">Loading steps…</p>}
        {tl.data && (tl.data.steps.length ? <StepList steps={tl.data.steps} /> : <p className="text-xs text-muted-foreground">No step log for this job.</p>)}
        {tl.data?.log && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">Full engine log{tl.data.truncated ? ' (last 400 lines)' : ''}</summary>
            <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap text-muted-foreground">{tl.data.log}</pre>
          </details>
        )}
      </div>
    </details>
  )
}

/** One-by-one review: mark the edit ready to upload and go to the next one to review
 *  (oldest first), or skip it for now. */
function ReviewBar({ job }: { job: Job }) {
  const qc = useQueryClient()
  const nav = useNavigate()
  const all = useJobs()
  const queue = (all.data || []).filter((j) => j.status === 'done' && !j.ready && j.has_output !== false).sort((a, b) => a.created - b.created)
  const others = queue.filter((j) => j.id !== job.id)
  const next = others.find((j) => j.created > job.created) || others[0]
  const goNext = () => next && nav(`/jobs/${next.id}`, { replace: true })
  const mark = useMutation({
    mutationFn: (ready: boolean) => api.post<Job>(`/api/jobs/${job.id}/ready`, { ready }),
    onSuccess: (j, ready) => {
      qc.setQueryData(['job', job.id], (old: Job | undefined) => (old ? { ...old, ready: j.ready } : old))
      qc.invalidateQueries({ queryKey: ['jobs'] })
      if (!ready) return
      toast.success(`${jobTitle(job)} is ready to upload`, {
        action: { label: 'Undo', onClick: () => api.post(`/api/jobs/${job.id}/ready`, { ready: false }).then(() => qc.invalidateQueries()) },
      })
      goNext()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const left = others.length
  if (job.ready)
    return (
      <div className="grid gap-2 rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm">
        <p className="flex items-center gap-2 font-medium text-primary">
          <Upload className="size-4" /> Ready to upload
          <button className="ml-auto text-xs font-normal text-muted-foreground underline" onClick={() => mark.mutate(false)} disabled={mark.isPending}>
            Undo
          </button>
        </p>
        <Button variant="secondary" size="sm" disabled={!next} onClick={goNext}>
          {next ? <>Next to review ({left}) <ArrowRight /></> : 'Nothing left to review'}
        </Button>
      </div>
    )
  return (
    <div className="grid gap-2 rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">
        Watched it and happy with it? {left > 0 ? `${left} more to review after this one.` : 'This is the last one to review.'}
      </p>
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Button onClick={() => mark.mutate(true)} disabled={mark.isPending}>
          {mark.isPending ? <Loader2 className="animate-spin" /> : <Check />}
          {next ? 'Ready to upload · next' : 'Mark ready to upload'}
        </Button>
        <Button variant="outline" disabled={!next} onClick={goNext} title="Leave it for later and open the next one">
          Skip <ArrowRight />
        </Button>
      </div>
    </div>
  )
}
