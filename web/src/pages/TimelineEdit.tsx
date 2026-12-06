import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { TimelineEditor } from '@/components/timeline/TimelineEditor'
import { Button } from '@/components/ui/button'
import { api, jobTitle, type Job } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useUnsavedGuard } from '@/lib/useUnsavedGuard'

/** Fix on the timeline: the editor on a page of its own (opened from the job's Redo tab). */
export default function TimelineEdit() {
  const t = useT()
  const { id = '' } = useParams()
  const nav = useNavigate()
  const loc = useLocation()
  const fromJob = !!(loc.state as { fromJob?: boolean } | null)?.fromJob
  const [dirty, setDirty] = useState(false)
  const { allowLeave } = useUnsavedGuard(dirty)
  const { data: job, isLoading, error } = useQuery({
    queryKey: ['job', id],
    queryFn: () => api.get<Job>(`/api/jobs/${id}`),
    refetchInterval: (q) => (['running', 'queued'].includes(q.state.data?.status || '') ? 1500 : false),
  })
  // back to the job's Redo tab, where the timeline was opened from
  const back = () => (fromJob ? nav(-1) : nav(`/jobs/${id}?tab=redo`, { replace: true }))
  // a render was queued: the edits are saved, go and watch its progress on the job's Overview
  const leave = () => {
    allowLeave()
    nav(`/jobs/${id}`, { replace: true })
  }

  if (isLoading) {
    return (
      <p className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> {t.timeline.loadingJob}
      </p>
    )
  }
  // a failed refetch keeps the job (and the unsaved edits on screen): only no job at all is an error
  if (!job) {
    return (
      <div className="grid gap-2 p-6 text-sm">
        <p className="text-muted-foreground">{(error as Error | null)?.message || t.timeline.jobNotFound}</p>
        <Link to="/jobs" className="underline">
          {t.timeline.backToJobs}
        </Link>
      </div>
    )
  }
  const header = (
    <>
      <Button size="sm" variant="outline" onClick={back}>
        <ArrowLeft /> {t.timeline.backToJob}
      </Button>
      <div className="min-w-0">
        <p className="truncate font-semibold">{jobTitle(job)}</p>
        <p className="truncate text-xs text-muted-foreground">
          {t.timeline.title}
          {job.product_name ? ` · ${job.product_name}` : ''}
        </p>
      </div>
    </>
  )
  return <TimelineEditor key={job.id} job={job} header={header} onDirtyChange={setDirty} onRendering={leave} />
}
