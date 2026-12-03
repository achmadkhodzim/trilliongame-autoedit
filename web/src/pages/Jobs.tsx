import { useQuery } from '@tanstack/react-query'
import { Clapperboard, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Empty, jobThumbUrl, Page, PageHeader, StatusBadge, Thumb } from '@/components/common'
import { Button } from '@/components/ui/button'
import { api, timeAgo, type Job } from '@/lib/api'
import { cn } from '@/lib/utils'

const FILTERS = [
  { k: 'all', label: 'All' },
  { k: 'active', label: 'In progress' },
  { k: 'done', label: 'Done' },
  { k: 'failed', label: 'Failed' },
] as const

export function useJobs() {
  return useQuery({
    queryKey: ['jobs'],
    queryFn: () => api.get<Job[]>('/api/jobs'),
    refetchInterval: (q) =>
      (q.state.data || []).some((j) => j.status === 'running' || j.status === 'queued') ? 1500 : 8000,
  })
}

export default function Jobs() {
  const { data: jobs = [], isLoading } = useJobs()
  const [f, setF] = useState<(typeof FILTERS)[number]['k']>('all')
  const nav = useNavigate()
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued')
  const shown = jobs.filter((j) =>
    f === 'all' ? true : f === 'active' ? active.includes(j) : f === 'done' ? j.status === 'done' : j.status === 'failed' || j.status === 'canceled',
  )

  return (
    <>
      <PageHeader
        title="Jobs"
        sub={active.length ? `${active.length} in progress` : `${jobs.length} edits`}
      >
        <Button size="sm" className="md:hidden" onClick={() => nav('/new')}>
          <Plus /> New
        </Button>
      </PageHeader>
      <Page>
        <div className="mb-4 flex gap-2 overflow-x-auto no-scrollbar">
          {FILTERS.map((x) => (
            <button
              key={x.k}
              onClick={() => setF(x.k)}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1 text-sm',
                f === x.k ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground',
              )}
            >
              {x.label}
              {x.k === 'active' && active.length > 0 && ` (${active.length})`}
            </button>
          ))}
        </div>

        {!isLoading && shown.length === 0 && (
          <Empty icon={<Clapperboard className="size-8" />} title={jobs.length ? 'Nothing here' : 'No edits yet'}>
            <Button onClick={() => nav('/new')}>
              <Plus /> New edit
            </Button>
          </Empty>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {shown.map((j) => (
            <JobCard key={j.id} job={j} />
          ))}
        </div>
      </Page>
    </>
  )
}

function JobCard({ job }: { job: Job }) {
  const running = job.status === 'running'
  return (
    <Link
      to={`/jobs/${job.id}`}
      className="group overflow-hidden rounded-xl border bg-card transition hover:border-primary/60"
    >
      <div className="relative aspect-[9/16] w-full">
        <Thumb src={jobThumbUrl(job)} className="size-full" />
        <div className="absolute left-2 top-2">
          <StatusBadge job={job} />
        </div>
        {(running || job.status === 'queued') && (
          // The edit "fills up" the frame as it progresses.
          <div
            className="absolute inset-x-0 bottom-0 border-t-2 border-primary bg-primary/20 transition-[height] duration-700 ease-out"
            style={{ height: `${Math.max(3, Math.round(job.progress * 100))}%` }}
          >
            <span className="absolute -top-7 right-2 rounded bg-primary px-1.5 py-0.5 text-xs font-bold tabular-nums text-primary-foreground">
              {Math.round(job.progress * 100)}%
            </span>
          </div>
        )}
      </div>
      <div className="p-2.5">
        <p className="line-clamp-2 text-sm font-semibold leading-tight">
          {job.product_name || (job.candidates ? 'Matching product…' : 'Unknown product')}
        </p>
        <p className="mt-1 flex justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">{job.video_name}</span>
          <span className="shrink-0">{timeAgo(job.created)}</span>
        </p>
      </div>
    </Link>
  )
}
