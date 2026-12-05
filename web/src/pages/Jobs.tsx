import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clapperboard, LayoutGrid, List, Loader2, MoreVertical, Package, Plus, RotateCcw, Square, Trash2, X } from 'lucide-react'
import { DropdownMenu, Popover } from 'radix-ui'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams, type LinkProps } from 'react-router-dom'
import { toast } from 'sonner'
import { ScrollRow } from '@/components/ScrollRow'
import { Empty, jobThumbUrl, Page, PageHeader, StatusBadge, Thumb } from '@/components/common'
import { AccountSelect } from '@/components/AccountSelect'
import { ProductSearch } from '@/components/ProductSearch'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useAccounts } from '@/lib/accounts'
import { api, fmtSec, jobTitle, timeAgo, type Job, type Template } from '@/lib/api'
import { accountTargets, byAccount } from '@/lib/jobAccounts'
import { useMe } from '@/lib/me'
import { cn } from '@/lib/utils'

/** A link to the job; the admin's read-only list shows plain rows instead. */
function JobLink({ readOnly, ...p }: LinkProps & { readOnly?: boolean }) {
  return readOnly ? <div className={p.className}>{p.children as React.ReactNode}</div> : <Link {...p} />
}

const FILTERS = [
  { k: 'all', label: 'All' },
  { k: 'active', label: 'In progress' },
  { k: 'review', label: 'To review' },
  { k: 'ready', label: 'Ready to upload' },
  { k: 'done', label: 'Done' },
  { k: 'failed', label: 'Needs attention' },
] as const

/** The newest 200 edits, or every edit of one product. */
export function useJobs(product?: string | null) {
  return useQuery({
    queryKey: product ? ['jobs', { product }] : ['jobs'],
    queryFn: () => api.get<Job[]>(product ? `/api/jobs?product=${encodeURIComponent(product)}` : '/api/jobs'),
    refetchInterval: (q) =>
      (q.state.data || []).some((j) => j.status === 'running' || j.status === 'queued') ? 1500 : 8000,
  })
}

export default function Jobs() {
  const [sp, setSp] = useSearchParams()
  const product = sp.get('product')
  const { data: jobs = [], isLoading } = useJobs(product)
  const role = useMe().data?.role
  const readOnly = role === 'admin'
  const setProduct = (id: string | null) =>
    setSp((cur) => {
      const n = new URLSearchParams(cur)
      if (id) n.set('product', id)
      else n.delete('product')
      return n
    })
  const fromUrl = (): (typeof FILTERS)[number]['k'] => {
    const v = sp.get('filter')
    return v === 'attention' ? 'failed' : v === 'done' || v === 'review' || v === 'ready' || v === 'active' ? v : 'all'
  }
  const [f, setF] = useState(fromUrl)
  // follow the URL when it changes (e.g. the Jobs menu item after ?filter=attention)
  const [urlFilter, setUrlFilter] = useState(sp.get('filter'))
  if (sp.get('filter') !== urlFilter) {
    setUrlFilter(sp.get('filter'))
    setF(fromUrl())
  }
  const [view, setViewState] = useState<'grid' | 'list'>(() => (localStorage.getItem('jobs-view') === 'grid' ? 'grid' : 'list'))
  const setView = (v: 'grid' | 'list') => {
    localStorage.setItem('jobs-view', v)
    setViewState(v)
  }
  const nav = useNavigate()
  const accounts = useAccounts().data ?? []
  const [acct, setAcct] = useState('all') // 'all', 'none' or an account id
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued')
  const inAccount = byAccount(jobs, acct)
  const shown = inAccount.filter((j) =>
    f === 'all'
      ? true
      : f === 'active'
        ? active.includes(j)
        : f === 'done'
          ? j.status === 'done'
          : f === 'review'
            ? j.status === 'done' && !j.ready
            : f === 'ready'
              ? j.status === 'done' && !!j.ready
              : j.status === 'failed' || j.status === 'canceled' || j.status === 'needs_product',
  )
  const count = (k: string) =>
    k === 'review' ? inAccount.filter((j) => j.status === 'done' && !j.ready).length : k === 'ready' ? inAccount.filter((j) => j.status === 'done' && j.ready).length : 0

  return (
    <>
      <PageHeader
        title="Jobs"
        sub={
          product
            ? `${jobs.length} edit${jobs.length === 1 ? '' : 's'} of ${jobs[0]?.product_name || 'this product'}`
            : active.length
              ? `${active.length} in progress`
              : `${jobs.length} edits`
        }
      >
        {role === 'owner' && <SetAccount jobs={shown} />}
        {!readOnly && (
          <Button size="sm" className="md:hidden" onClick={() => nav('/new')}>
            <Plus /> New
          </Button>
        )}
      </PageHeader>
      <Page>
        <div className="mb-4 flex items-center gap-2">
        <ScrollRow active={f} className="flex-1" innerClassName="gap-2">
          <ProductFilter product={product} name={jobs[0]?.product_name} onChange={setProduct} />
          {FILTERS.map((x) => (
            <button
              key={x.k}
              data-active={f === x.k}
              onClick={() => setF(x.k)}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1 text-sm',
                f === x.k ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground',
              )}
            >
              {x.label}
              {x.k === 'active' && active.length > 0 && ` (${active.length})`}
              {count(x.k) > 0 && ` (${count(x.k)})`}
            </button>
          ))}
        </ScrollRow>
          {accounts.length > 0 && (
            <Select value={acct} onValueChange={setAcct}>
              <SelectTrigger size="sm" className="w-36 shrink-0" aria-label="Account">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All accounts</SelectItem>
                <SelectItem value="none">No account</SelectItem>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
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
            {!readOnly && (
              <Button onClick={() => nav('/new')}>
                <Plus /> New edit
              </Button>
            )}
          </Empty>
        )}

        {view === 'grid' ? (
          <div className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-3 @5xl/main:grid-cols-4">
            {shown.map((j) => (
              <JobCard key={j.id} job={j} readOnly={readOnly} />
            ))}
          </div>
        ) : (
          shown.length > 0 && (
            <div className="overflow-hidden rounded-xl border bg-card">
              <div className="hidden grid-cols-[48px_minmax(0,1fr)_120px_110px_70px_70px_80px_36px] gap-3 border-b px-3 py-2 text-xs text-muted-foreground @5xl/main:grid">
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
                  <JobRow key={j.id} job={j} readOnly={readOnly} />
                ))}
              </ul>
            </div>
          )
        )}
      </Page>
    </>
  )
}

function JobCard({ job, readOnly }: { job: Job; readOnly?: boolean }) {
  const running = job.status === 'running'
  return (
    <JobLink
      readOnly={readOnly}
      to={`/jobs/${job.id}`}
      className="group overflow-hidden rounded-xl border bg-card transition hover:border-primary/60"
    >
      <div className="relative aspect-[9/16] w-full">
        <Thumb src={jobThumbUrl(job)} className="size-full" />
        <div className="absolute left-2 top-2">
          <StatusBadge job={job} />
        </div>
        <div className="absolute right-1.5 top-1.5">
          {!readOnly && <JobActions job={job} overlay />}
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
        <p className="truncate text-sm font-semibold leading-tight">{jobTitle(job)}{job.video_id && <span className="ml-1.5 font-mono text-[10px] font-normal text-muted-foreground">{job.video_id}</span>}</p>
        <p className="mt-1 flex justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">{productLabel(job)}{job.account_name && ` · ${job.account_name}`}</span>
          <span className="shrink-0">{timeAgo(job.created)}</span>
        </p>
      </div>
    </JobLink>
  )
}

/** Owner: put the edits shown (after the filters) that have no account under one account; moving
 *  edits away from another account is opt-in and confirmed. A video with upload reports is refused. */
function SetAccount({ jobs }: { jobs: Job[] }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [account, setAccount] = useState('')
  const [alsoMove, setAlsoMove] = useState(false)
  const [busy, setBusy] = useState(false)
  const { todo, moving } = accountTargets(jobs, account, alsoMove)
  const blank = jobs.filter((j) => !j.account_id).length
  const run = async () => {
    if (!account || !todo.length) return
    if (moving && !confirm(`Move ${moving} video${moving === 1 ? '' : 's'} away from another account?`)) return
    setBusy(true)
    let ok = 0
    let refused = 0
    const other: string[] = []
    const queue = [...todo]
    const worker = async () => {
      for (let j = queue.shift(); j; j = queue.shift()) {
        try {
          await api.put(`/api/jobs/${j.id}/account`, { account_id: account })
          ok++
        } catch (e) {
          const m = (e as Error).message
          if (m.includes('Remove its upload reports first')) refused++
          else other.push(m)
        }
      }
    }
    await Promise.all([worker(), worker(), worker()])
    setBusy(false)
    setOpen(false)
    await qc.invalidateQueries({ queryKey: ['jobs'] })
    const parts = [`${ok} updated`]
    if (refused) parts.push(`${refused} refused: Remove its upload reports first`)
    if (other.length) parts.push(`${other.length} failed: ${other[0]}`)
    if (refused || other.length) toast.warning(parts.join(', '))
    else toast.success(parts.join(', '))
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button size="sm" variant="outline" disabled={!jobs.length}>
          Set account
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className="z-50 grid w-72 gap-2 rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg">
          <p className="text-xs text-muted-foreground">
            Sets the account of the {blank} edit{blank === 1 ? '' : 's'} shown with no account. Change the filters to pick which.
          </p>
          <AccountSelect value={account} onChange={setAccount} disabled={busy} />
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={alsoMove} disabled={busy} onChange={(e) => setAlsoMove(e.target.checked)} />
            Also move videos that have another account
          </label>
          <Button size="sm" disabled={!account || busy || !todo.length} onClick={() => void run()}>
            {busy && <Loader2 className="animate-spin" />} Set account{todo.length ? ` (${todo.length})` : ''}
          </Button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function productLabel(job: Job) {
  if (job.status === 'needs_product') return job.match_info?.guess?.name ? `Needs link: ${job.match_info.guess.name}` : 'Product link needed'
  return job.product_name || (job.candidates ? 'Matching product…' : 'Unknown product')
}

function JobRow({ job, readOnly }: { job: Job; readOnly?: boolean }) {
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
      <JobLink
        readOnly={readOnly}
        to={`/jobs/${job.id}`}
        className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 hover:bg-accent/40 @5xl/main:grid-cols-[48px_minmax(0,1fr)_120px_110px_70px_70px_80px_36px]"
      >
        <Thumb src={jobThumbUrl(job)} className="aspect-[9/16] w-12 rounded-md" />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{jobTitle(job)}{job.video_id && <span className="ml-1.5 font-mono text-[10px] font-normal text-muted-foreground">{job.video_id}</span>}</p>
          <p className="truncate text-xs text-muted-foreground">{productLabel(job)}{job.account_name && ` · ${job.account_name}`}</p>
          {extras.length > 0 && <p className="truncate text-[11px] text-muted-foreground/80">{extras.join(' · ')}</p>}
          {/* compact details for narrow screens */}
          <p className="mt-0.5 truncate text-xs text-muted-foreground @5xl/main:hidden">
            {length}
            {st?.size_mb ? ` · ${Math.round(st.size_mb)} MB` : ''} · {timeAgo(job.created)}
          </p>
          {active && (
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all duration-700" style={{ width: `${Math.max(3, Math.round(job.progress * 100))}%` }} />
            </div>
          )}
        </div>
        <div className="flex items-center gap-1 justify-self-end @5xl/main:justify-self-start">
          <StatusBadge job={job} />
          {!readOnly && (
            <span className="@5xl/main:hidden">
              <JobActions job={job} />
            </span>
          )}
        </div>
        <span className="hidden font-mono text-xs tabular-nums @5xl/main:block">{length}</span>
        <span className="hidden font-mono text-xs tabular-nums text-muted-foreground @5xl/main:block">{st?.removed ? `-${fmtSec(st.removed)}` : '–'}</span>
        <span className="hidden font-mono text-xs tabular-nums text-muted-foreground @5xl/main:block">{st?.size_mb ? `${Math.round(st.size_mb)} MB` : '–'}</span>
        <span className="hidden text-right text-xs text-muted-foreground @5xl/main:block">{timeAgo(job.created)}</span>
        <span className="hidden justify-self-end @5xl/main:block">{!readOnly && <JobActions job={job} />}</span>
      </JobLink>
    </li>
  )
}

/** Stop a running/queued job; otherwise a menu to re-render, redo or delete it. */
function JobActions({ job, overlay }: { job: Job; overlay?: boolean }) {
  const isOwner = useMe().data?.role === 'owner' // deleting a job is owner only
  const qc = useQueryClient()
  const active = job.status === 'running' || job.status === 'queued'
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api.get<Template[]>('/api/templates'), enabled: !active })
  const done = () => qc.invalidateQueries({ queryKey: ['jobs'] })
  const fail = (e: Error) => toast.error(e.message)
  const stop = useMutation({
    mutationFn: () => api.post(`/api/jobs/${job.id}/cancel`),
    onSuccess: () => {
      toast.success(`Stopped ${jobTitle(job)}`)
      done()
    },
    onError: fail,
  })
  const rerun = useMutation({
    mutationFn: (v: { from: string; template?: string }) => api.post<Job>(`/api/jobs/${job.id}/rerun`, { from_step: v.from, template: v.template ?? job.template }),
    onSuccess: () => {
      toast.success(`${jobTitle(job)} queued again`)
      qc.invalidateQueries({ queryKey: ['job', job.id] })
      done()
    },
    onError: fail,
  })
  const del = useMutation({
    mutationFn: () => api.del(`/api/jobs/${job.id}?files=true`),
    onSuccess: () => {
      toast.success(`Deleted ${jobTitle(job)}`)
      qc.removeQueries({ queryKey: ['job', job.id] })
      done()
    },
    onError: fail,
  })
  const busy = stop.isPending || del.isPending || rerun.isPending || (job.status === 'running' && stop.isSuccess)
  const btn = cn(
    'flex size-7 items-center justify-center rounded-md transition disabled:opacity-50',
    overlay ? 'bg-black/55 text-white backdrop-blur hover:bg-black/75' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
  )
  const halt = (e: { preventDefault: () => void; stopPropagation: () => void }) => {
    e.preventDefault()
    e.stopPropagation()
  }
  if (active)
    return (
      <button type="button" title="Stop this edit" aria-label="Stop this edit" disabled={busy} onClick={(e) => (halt(e), stop.mutate())} className={cn(btn, 'hover:text-amber-300')}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Square className="size-3.5 fill-current" />}
      </button>
    )
  const canRedo = job.status !== 'needs_product'
  const others = (templates.data || []).filter((t) => t.name !== job.template)
  const item = 'flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent'
  const name = (t: string) => (t === 'default' ? 'Default' : t)
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button type="button" title="Redo or delete" aria-label="Redo or delete" disabled={busy} onClick={halt} className={btn}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <MoreVertical className="size-4" />}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          onClick={(e) => e.stopPropagation()}
          className="z-50 min-w-56 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {canRedo && (
            <>
              <DropdownMenu.Item className={item} onSelect={() => rerun.mutate({ from: 'edl' })}>
                <RotateCcw className="size-4" />
                <span className="grid">
                  Re-render
                  <span className="text-xs text-muted-foreground">Same style ({name(job.template)}), keeps the transcript</span>
                </span>
              </DropdownMenu.Item>
              {others.length > 0 && (
                <DropdownMenu.Sub>
                  <DropdownMenu.SubTrigger className={item}>
                    <RotateCcw className="size-4" /> Re-render with style…
                  </DropdownMenu.SubTrigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.SubContent onClick={(e) => e.stopPropagation()} className="z-50 min-w-40 rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
                      {others.map((t) => (
                        <DropdownMenu.Item key={t.name} className={item} onSelect={() => rerun.mutate({ from: 'edl', template: t.name })}>
                          {name(t.name)}
                        </DropdownMenu.Item>
                      ))}
                    </DropdownMenu.SubContent>
                  </DropdownMenu.Portal>
                </DropdownMenu.Sub>
              )}
              <DropdownMenu.Item className={item} onSelect={() => rerun.mutate({ from: 'transcribe' })}>
                <RotateCcw className="size-4" />
                <span className="grid">
                  Redo everything
                  <span className="text-xs text-muted-foreground">From the transcript on (slower)</span>
                </span>
              </DropdownMenu.Item>
              {isOwner && <DropdownMenu.Separator className="-mx-1 my-1 h-px bg-border" />}
            </>
          )}
          {isOwner && (
            <DropdownMenu.Item
              className={cn(item, 'text-bad')}
              onSelect={() => {
                if (confirm(`Delete ${jobTitle(job)} and its edited video and thumbnails? The original video stays in input.`)) del.mutate()
              }}
            >
              <Trash2 className="size-4" /> Delete
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** "Product" filter: pick a product with the search box; the chip clears it. */
function ProductFilter({ product, name, onChange }: { product: string | null; name?: string | null; onChange: (id: string | null) => void }) {
  const [open, setOpen] = useState(false)
  if (product)
    return (
      <span className="flex max-w-64 shrink-0 items-center gap-1.5 rounded-full border border-primary bg-primary/10 py-0.5 pr-1 pl-1 text-sm">
        <Thumb src={`/api/products/${product}/photo`} className="size-6 rounded-full" />
        <span className="truncate">{name || 'This product'}</span>
        <button type="button" aria-label="Show all products" onClick={() => onChange(null)} className="rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </span>
    )
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button className="flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-sm text-muted-foreground hover:text-foreground">
          <Package className="size-3.5" /> Product
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} className="z-50 w-80 rounded-lg border bg-popover p-2 text-popover-foreground shadow-lg">
          <ProductSearch
            autoFocus
            placeholder="Show videos of…"
            onPick={(p) => {
              setOpen(false)
              onChange(p.id)
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
