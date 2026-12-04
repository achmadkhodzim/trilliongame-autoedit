import { useQuery } from '@tanstack/react-query'
import { Activity as ActivityIcon, CheckCircle2, ChevronRight, CircleDashed, Loader2, MinusCircle, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ResourceMonitor } from '@/components/ResourceMonitor'
import { Empty, Page, PageHeader, StatusBadge } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { api, fmtSec, jobTitle, STEP_LABEL, timeAgo, type Job, type StepTime, type Timeline } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useJobs } from '@/pages/Jobs'

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

function useTimeline(id: string, live: boolean, enabled = true) {
  return useQuery({
    queryKey: ['timeline', id],
    queryFn: () => api.get<Timeline>(`/api/jobs/${id}/timeline`),
    refetchInterval: live ? 2000 : false,
    enabled,
  })
}

const name = (j: Job) => jobTitle(j)

export default function Activity() {
  const { data: jobs = [], isLoading } = useJobs()
  const [limit, setLimit] = useState(30)
  const running = jobs.filter((j) => j.status === 'running')
  const queued = jobs.filter((j) => j.status === 'queued').sort((a, b) => a.created - b.created)
  const history = jobs
    .filter((j) => j.status === 'done' || j.status === 'failed' || j.status === 'canceled')
    .sort((a, b) => (b.finished ?? b.updated) - (a.finished ?? a.updated))

  return (
    <>
      <PageHeader title="Activity" sub="What is running, what is next, and what already finished" />
      <Page className="grid grid-cols-[minmax(0,1fr)] gap-6">
        {!isLoading && jobs.length === 0 && (
          <Empty icon={<ActivityIcon />} title="Nothing yet">
            Start a new edit and it shows up here.
          </Empty>
        )}

        <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
          <h2 className="text-sm font-semibold">Machine</h2>
          <ResourceMonitor />
        </section>

        <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
          <h2 className="text-sm font-semibold">Running now</h2>
          {running.length ? (
            running.map((j) => <RunningCard key={j.id} job={j} />)
          ) : (
            <p className="text-sm text-muted-foreground">Idle — no job is running.</p>
          )}
        </section>

        <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
          <h2 className="text-sm font-semibold">
            Up next <span className="font-normal text-muted-foreground">({queued.length})</span>
          </h2>
          {queued.length ? (
            <Card className="py-0">
              <ol className="divide-y">
                {queued.map((j, i) => (
                  <li key={j.id}>
                    <Link to={`/jobs/${j.id}`} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-accent/50">
                      <span className="w-6 text-center font-mono text-xs text-muted-foreground">#{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate">
                        {name(j)} <span className="text-muted-foreground">· {j.product_name || 'Matching product…'}</span>
                      </span>
                      <span className="hidden text-xs text-muted-foreground sm:inline">{j.from_step ? `redo from ${STEP_LABEL[j.from_step] || j.from_step}` : j.template}</span>
                      <span className="text-xs text-muted-foreground">queued {timeAgo(j.created)}</span>
                    </Link>
                  </li>
                ))}
              </ol>
            </Card>
          ) : (
            <p className="text-sm text-muted-foreground">Queue is empty.</p>
          )}
        </section>

        <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
          <h2 className="text-sm font-semibold">
            History <span className="font-normal text-muted-foreground">({history.length})</span>
          </h2>
          {history.length ? (
            <Card className="py-0">
              <ul className="divide-y">
                {history.slice(0, limit).map((j) => (
                  <HistoryRow key={j.id} job={j} />
                ))}
              </ul>
            </Card>
          ) : (
            <p className="text-sm text-muted-foreground">No finished jobs yet.</p>
          )}
          {history.length > limit && (
            <Button variant="ghost" size="sm" className="justify-self-center" onClick={() => setLimit((l) => l + 30)}>
              Show more
            </Button>
          )}
        </section>
      </Page>
    </>
  )
}

function RunningCard({ job }: { job: Job }) {
  const now = useNow()
  const tl = useTimeline(job.id, true)
  const elapsed = job.started ? now - job.started : null
  return (
    <Card>
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/jobs/${job.id}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
            {name(job)} <span className="font-normal text-muted-foreground">· {job.product_name || 'Matching product…'}</span>
          </Link>
          <StatusBadge job={job} />
          <span className="font-mono text-xs tabular-nums text-muted-foreground">{fmtSec(elapsed)}</span>
        </div>
        <Progress value={Math.round(job.progress * 100)} />
        {tl.data && <StepList steps={tl.data.steps} />}
        {tl.data?.log && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">Live log</summary>
            <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap text-muted-foreground">{tl.data.log.split('\n').slice(-40).join('\n')}</pre>
          </details>
        )}
      </CardContent>
    </Card>
  )
}

function HistoryRow({ job }: { job: Job }) {
  const [open, setOpen] = useState(false)
  const tl = useTimeline(job.id, false, open)
  const total = job.started && job.finished ? job.finished - job.started : null
  const stepSum = tl.data?.steps.reduce((a, s) => a + (s.sec || 0), 0)
  return (
    <li>
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-accent/50">
        <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
        <span className="min-w-0 flex-1 truncate">
          {name(job)} <span className="text-muted-foreground">· {job.product_name || 'Matching product…'}</span>
        </span>
        <StatusBadge job={job} />
        <span className="w-12 text-right font-mono text-xs tabular-nums text-muted-foreground" title="Total time of the last run">
          {fmtSec(total ?? (stepSum || null))}
        </span>
        <span className="hidden w-20 text-right text-xs text-muted-foreground sm:inline">{timeAgo(job.finished ?? job.updated)}</span>
      </button>
      {open && (
        <div className="grid gap-3 border-t bg-muted/30 px-4 py-3 text-sm">
          {job.error && <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-bad/10 p-2 text-xs text-bad">{job.error}</pre>}
          {tl.isLoading && <p className="text-xs text-muted-foreground">Loading steps…</p>}
          {tl.data && (tl.data.steps.length ? <StepList steps={tl.data.steps} /> : <p className="text-xs text-muted-foreground">No step log for this job.</p>)}
          {tl.data?.log && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">Full engine log{tl.data.truncated ? ' (last 400 lines)' : ''}</summary>
              <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap text-muted-foreground">{tl.data.log}</pre>
            </details>
          )}
          <Link to={`/jobs/${job.id}`} className="justify-self-start text-xs font-medium text-primary hover:underline">
            Open job →
          </Link>
        </div>
      )}
    </li>
  )
}

function StepList({ steps }: { steps: StepTime[] }) {
  return (
    <ul className="grid gap-1 text-xs sm:grid-cols-2">
      {steps.map((s) => (
        <li key={s.step} className="flex items-center gap-2">
          <StepIcon status={s.status} />
          <span className={cn('flex-1', s.status === 'skipped' && 'text-muted-foreground')}>{STEP_LABEL[s.step] || s.step}</span>
          <span className="font-mono tabular-nums text-muted-foreground">
            {s.status === 'skipped' ? 'reused' : s.status === 'running' ? 'running…' : s.status === 'stopped' ? 'stopped' : s.sec != null ? `${s.sec.toFixed(1)}s` : s.status}
          </span>
        </li>
      ))}
    </ul>
  )
}

function StepIcon({ status }: { status: StepTime['status'] }) {
  if (status === 'done') return <CheckCircle2 className="size-3.5 text-ok" />
  if (status === 'running') return <Loader2 className="size-3.5 animate-spin text-run" />
  if (status === 'failed') return <XCircle className="size-3.5 text-bad" />
  if (status === 'stopped') return <MinusCircle className="size-3.5 text-muted-foreground" />
  return <CircleDashed className="size-3.5 text-muted-foreground" />
}
