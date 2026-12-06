// Live job pieces shared by the Dashboard and the job page: running card, step timings.
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, CircleDashed, Loader2, MinusCircle, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { StatusBadge } from '@/components/common'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { api, fmtSec, jobTitle, stepLabel, type Job, type StepTime, type Timeline } from '@/lib/api'
import { fmtNumber, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

export function useTimeline(id: string, live: boolean, enabled = true) {
  return useQuery({
    queryKey: ['timeline', id],
    queryFn: () => api.get<Timeline>(`/api/jobs/${id}/timeline`),
    refetchInterval: live ? 2000 : false,
    enabled,
  })
}

/** The running edit: progress, steps and log. `compact` puts the steps behind a toggle. */
export function RunningCard({ job, compact = false }: { job: Job; compact?: boolean }) {
  const t = useT().shell.steps
  const now = useNow()
  const tl = useTimeline(job.id, true)
  const elapsed = job.started ? now - job.started : null
  return (
    <Card>
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/jobs/${job.id}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
            {jobTitle(job)} <span className="font-normal text-muted-foreground">· {job.product_name || t.matchingProduct}</span>
          </Link>
          <StatusBadge job={job} />
          <span className="font-mono text-xs tabular-nums text-muted-foreground">{fmtSec(elapsed)}</span>
        </div>
        <Progress value={Math.round(job.progress * 100)} />
        {tl.data && !compact && <StepList steps={tl.data.steps} />}
        {tl.data && compact && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">{t.steps}</summary>
            <div className="mt-2">
              <StepList steps={tl.data.steps} />
            </div>
          </details>
        )}
        {tl.data?.log && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">{t.liveLog}</summary>
            <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap text-muted-foreground">{tl.data.log.split('\n').slice(-40).join('\n')}</pre>
          </details>
        )}
      </CardContent>
    </Card>
  )
}

export function StepList({ steps }: { steps: StepTime[] }) {
  const t = useT().shell.steps
  return (
    <ul className="grid gap-1 text-xs @2xl/main:grid-cols-2">
      {steps.map((s) => (
        <li key={s.step} className="flex items-center gap-2">
          <StepIcon status={s.status} />
          <span className={cn('flex-1', s.status === 'skipped' && 'text-muted-foreground')}>{stepLabel(s.step) || s.step}</span>
          <span className="font-mono tabular-nums text-muted-foreground">
            {s.status === 'skipped' ? t.reused : s.status === 'running' ? t.running : s.status === 'stopped' ? t.stopped : s.sec != null ? `${fmtNumber(s.sec, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}s` : s.status}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function StepIcon({ status }: { status: StepTime['status'] }) {
  if (status === 'done') return <CheckCircle2 className="size-3.5 text-ok" />
  if (status === 'running') return <Loader2 className="size-3.5 animate-spin text-run" />
  if (status === 'failed') return <XCircle className="size-3.5 text-bad" />
  if (status === 'stopped') return <MinusCircle className="size-3.5 text-muted-foreground" />
  return <CircleDashed className="size-3.5 text-muted-foreground" />
}
