import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clapperboard, LayoutGrid, List, Loader2, Plus, Square, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Empty, jobThumbUrl, Page, PageHeader, StatusBadge, Thumb } from '@/components/common'
import { Button } from '@/components/ui/button'
import { api, fmtSec, jobTitle, timeAgo, type Job } from '@/lib/api'
import { cn } from '@/lib/utils'

const FILTERS = [
  { k: 'all', label: 'All' },
  { k: 'active', label: 'In progress' },
  { k: 'done', label: 'Done' },
  { k: 'failed', label: 'Needs attention' },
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
  const [view, setViewState] = useState<'grid' | 'list'>(() => (localStorage.getItem('jobs-view') === 'grid' ? 'grid' : 'list'))
  const setView = (v: 'grid' | 'list') => {
    localStorage.setItem('jobs-view', v)
    setViewState(v)
  }
  const nav = useNavigate()
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued')
  const shown = jobs.filter((j) =>
    f === 'all' ? true : f === 'active' ? active.includes(j) : f === 'done' ? j.status === 'done' : j.status === 'failed' || j.status === 'canceled' || j.status === 'needs_product',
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
        <div className="mb-4 flex items-center gap-2">
        <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto no-scrollbar">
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
          <div className="flex shrink-0 rounded-md border p-0.5">
            {(['list', 'grid'] as const).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                aria-label={v === 'list' ? 'List view' : 'Grid view'}
                className={cn('rounded p-1.5 text-muted-foreground', view === v && 'bg-accent text-foreground')}
              >
                {v === 'list' ? <List className="size-4" /> : <LayoutGrid className="size-4" />}
              </button>
            ))}
          </div>
        </div>

        {!isLoading && shown.length === 0 && (
          <Empty icon={<Clapperboard className="size-8" />} title={jobs.length ? 'Nothing here' : 'No edits yet'}>
            <Button onClick={() => nav('/new')}>
              <Plus /> New edit
            </Button>
          </Empty>
        )}

        {view === 'grid' ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {shown.map((j) => (
              <JobCard key={j.id} job={j} />
            ))}
          </div>
        ) : (
          shown.length > 0 && (
            <div className="overflow-hidden rounded-xl border bg-card">
              <div className="hidden grid-cols-[48px_minmax(0,1fr)_120px_110px_70px_70px_80px_36px] gap-3 border-b px-3 py-2 text-xs text-muted-foreground lg:grid">
                <span />
                <span>Video</span>
                <span>Status</span>
                <span>Length</span>
                <span>Cut</span>
                <span>Size</span>
                <span className="text-right">Created</span>
              </div>
              <ul className="divide-y">
                {shown.map((j) => (
                  <JobRow key={j.id} job={j} />
                ))}
              </ul>
            </div>
          )
        )}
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
        <div className="absolute right-1.5 top-1.5">
          <JobActions job={job} overlay />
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
        <p className="truncate text-sm font-semibold leading-tight">{jobTitle(job)}</p>
        <p className="mt-1 flex justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">{productLabel(job)}</span>
          <span className="shrink-0">{timeAgo(job.created)}</span>
        </p>
      </div>
    </Link>
  )
}

function productLabel(job: Job) {
  if (job.status === 'needs_product') return job.match_info?.guess?.name ? `Needs link: ${job.match_info.guess.name}` : 'Product link needed'
  return job.product_name || (job.candidates ? 'Matching product…' : 'Unknown product')
}

function JobRow({ job }: { job: Job }) {
  const st = job.stats
  const active = job.status === 'running' || job.status === 'queued'
  const length = st?.duration_in ? `${fmtSec(st.duration_in)} → ${fmtSec(st.duration_out)}` : '–'
  const extras = [
    st?.hook && 'hook',
    st?.zooms ? `${st.zooms} zooms` : null,
    st?.review_fixes ? `${st.review_fixes} review fix${st.review_fixes > 1 ? 'es' : ''}` : null,
    job.template !== 'default' && job.template,
  ].filter(Boolean)
  return (
    <li>
      <Link
        to={`/jobs/${job.id}`}
        className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 hover:bg-accent/40 lg:grid-cols-[48px_minmax(0,1fr)_120px_110px_70px_70px_80px_36px]"
      >
        <Thumb src={jobThumbUrl(job)} className="aspect-[9/16] w-12 rounded-md" />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{jobTitle(job)}</p>
          <p className="truncate text-xs text-muted-foreground">{productLabel(job)}</p>
          {extras.length > 0 && <p className="truncate text-[11px] text-muted-foreground/80">{extras.join(' · ')}</p>}
          {/* compact details for narrow screens */}
          <p className="mt-0.5 truncate text-xs text-muted-foreground lg:hidden">
            {length}
            {st?.size_mb ? ` · ${Math.round(st.size_mb)} MB` : ''} · {timeAgo(job.created)}
          </p>
          {active && (
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all duration-700" style={{ width: `${Math.max(3, Math.round(job.progress * 100))}%` }} />
            </div>
          )}
        </div>
        <div className="flex items-center gap-1 justify-self-end lg:justify-self-start">
          <StatusBadge job={job} />
          <span className="lg:hidden">
            <JobActions job={job} />
          </span>
        </div>
        <span className="hidden font-mono text-xs tabular-nums lg:block">{length}</span>
        <span className="hidden font-mono text-xs tabular-nums text-muted-foreground lg:block">{st?.removed ? `-${fmtSec(st.removed)}` : '–'}</span>
        <span className="hidden font-mono text-xs tabular-nums text-muted-foreground lg:block">{st?.size_mb ? `${Math.round(st.size_mb)} MB` : '–'}</span>
        <span className="hidden text-right text-xs text-muted-foreground lg:block">{timeAgo(job.created)}</span>
        <span className="hidden justify-self-end lg:block">
          <JobActions job={job} />
        </span>
      </Link>
    </li>
  )
}

/** Stop a running/queued job, or delete a finished one (with its output files). */
function JobActions({ job, overlay }: { job: Job; overlay?: boolean }) {
  const qc = useQueryClient()
  const active = job.status === 'running' || job.status === 'queued'
  const done = () => qc.invalidateQueries({ queryKey: ['jobs'] })
  const stop = useMutation({
    mutationFn: () => api.post(`/api/jobs/${job.id}/cancel`),
    onSuccess: () => {
      toast.success(`Stopped ${jobTitle(job)}`)
      done()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const del = useMutation({
    mutationFn: () => api.del(`/api/jobs/${job.id}?files=true`),
    onSuccess: () => {
      toast.success(`Deleted ${jobTitle(job)}`)
      qc.removeQueries({ queryKey: ['job', job.id] })
      done()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const busy = stop.isPending || del.isPending || (job.status === 'running' && stop.isSuccess)
  const label = active ? 'Stop this edit' : 'Delete this edit'
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={busy}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (active) stop.mutate()
        else if (confirm(`Delete ${jobTitle(job)} and its edited video and thumbnails? The original video stays in input.`)) del.mutate()
      }}
      className={cn(
        'flex size-7 items-center justify-center rounded-md transition disabled:opacity-50',
        overlay ? 'bg-black/55 text-white backdrop-blur hover:bg-black/75' : 'text-muted-foreground hover:bg-accent',
        active ? 'hover:text-amber-300' : 'hover:text-bad',
      )}
    >
      {busy ? <Loader2 className="size-4 animate-spin" /> : active ? <Square className="size-3.5 fill-current" /> : <Trash2 className="size-4" />}
    </button>
  )
}
