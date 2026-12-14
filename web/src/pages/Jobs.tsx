import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckSquare, Clapperboard, LayoutGrid, List, Loader2, MoreVertical, Package, Plus, RotateCcw, Square, Trash2, UserCog, X } from 'lucide-react'
import { DropdownMenu, Popover } from 'radix-ui'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams, type LinkProps } from 'react-router-dom'
import { toast } from 'sonner'
import { ScrollRow } from '@/components/ScrollRow'
import { Empty, jobThumbUrl, Page, PageHeader, StatusBadge, Thumb } from '@/components/common'
import { AccountSelect } from '@/components/AccountSelect'
import { DateRangePicker, useRangeChoice } from '@/components/DateRangePicker'
import { ProductSearch } from '@/components/ProductSearch'
import { SearchBox } from '@/components/SearchBox'
import { SelectAll } from '@/components/SelectAll'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AccountFilter } from '@/components/AccountFilter'
import { accountParam, useActiveAccount, usePageAccount, type AccountChoice } from '@/lib/activeAccount'
import { pickIds, REDO_FROM, redoPlan, type RedoFrom } from '@/lib/bulkRedo'
import { api, fmtSec, jobTitle, timeAgo, type Job, type Template } from '@/lib/api'
import { listRange, LIST_PRESETS, type Range } from '@/lib/dateRange'
import { useT, type Messages } from '@/lib/i18n'
import { accountTargets } from '@/lib/jobAccounts'
import { filterFromUrl, groupByProduct, JOB_FILTERS, jobMatches, jobsQuery, tabCounts, type JobFilter } from '@/lib/jobFilters'
import { saveListOrder } from '@/lib/reviewQueue'
import { useMe } from '@/lib/me'
import { cn } from '@/lib/utils'

/** What a row or card needs in "Select" mode: whether it is picked, and how to flip it. */
type Pick = { on: boolean; toggle: () => void }

/** A link to the job; the admin's read-only list shows plain rows instead, and "Select" mode a
 *  label, so a tap anywhere on the row flips its checkbox. */
function JobLink({ readOnly, pick, ...p }: LinkProps & { readOnly?: boolean; pick?: Pick }) {
  if (pick) return <label className={cn(p.className, 'cursor-pointer', pick.on && 'bg-primary/10')}>{p.children as React.ReactNode}</label>
  return readOnly ? <div className={p.className}>{p.children as React.ReactNode}</div> : <Link {...p} />
}

/** The checkbox of a row or card in "Select" mode. */
function PickBox({ job, pick, className }: { job: Job; pick: Pick; className?: string }) {
  const t = useT()
  return (
    <input
      type="checkbox"
      checked={pick.on}
      onChange={pick.toggle}
      aria-label={t.jobs.pickEdit(jobTitle(job))}
      className={cn('cursor-pointer accent-primary', className)}
    />
  )
}

/** The newest 200 edits, or every edit of one product; optionally within a date range and matching a search. */
export function useJobs(product?: string | null, filter?: { range: Range | null; q: string }, account?: AccountChoice) {
  const [active] = useActiveAccount()
  const { key, url } = jobsQuery(product, filter?.range ?? null, filter?.q ?? '', accountParam(account ?? active))
  return useQuery({
    queryKey: key,
    queryFn: () => api.get<Job[]>(url),
    // keep the old list on screen while the next search / range loads
    placeholderData: filter && (filter.range || filter.q.trim()) ? keepPreviousData : undefined,
    refetchInterval: (q) =>
      (q.state.data || []).some((j) => j.status === 'running' || j.status === 'queued') ? 1500 : 8000,
  })
}

/** `value`, but only after it stopped changing for `ms`. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return v
}

export default function Jobs() {
  const t = useT()
  const [sp, setSp] = useSearchParams()
  const product = sp.get('product')
  const [rangeChoice, setRangeChoice] = useRangeChoice('jobs-range', { fallback: { preset: 'all' }, presets: LIST_PRESETS })
  const [search, setSearch] = useState('')
  const q = useDebounced(search, 300)
  const range = listRange(rangeChoice, Date.now() / 1000)
  const [acct, setAcct] = usePageAccount()
  const { data: jobs = [], isLoading } = useJobs(product, { range, q }, acct)
  const [lastName, setLastName] = useState<{ id: string; name: string } | null>(null)
  const seenName = jobs[0]?.product_name
  if (product && seenName && (lastName?.id !== product || lastName.name !== seenName)) setLastName({ id: product, name: seenName })
  const productName = jobs[0]?.product_name || (lastName?.id === product ? lastName.name : null)
  const filtering = !!(q.trim() || range)
  const role = useMe().data?.role
  const readOnly = role === 'admin'
  const setProduct = (id: string | null) =>
    setSp((cur) => {
      const n = new URLSearchParams(cur)
      if (id) n.set('product', id)
      else n.delete('product')
      return n
    })
  // the tab lives in the URL, so going back from an edit lands on the same tab
  const f = filterFromUrl(sp.get('filter'))
  const setF = (k: JobFilter) =>
    setSp(
      (cur) => {
        const n = new URLSearchParams(cur)
        if (k === 'all') n.delete('filter')
        else n.set('filter', k)
        return n
      },
      { replace: true },
    )
  const [view, setViewState] = useState<'grid' | 'list'>(() => (localStorage.getItem('jobs-view') === 'grid' ? 'grid' : 'list'))
  const setView = (v: 'grid' | 'list') => {
    localStorage.setItem('jobs-view', v)
    setViewState(v)
  }
  const [grouped, setGroupedState] = useState(() => localStorage.getItem('jobs-group') === 'product')
  const setGrouped = (on: boolean) => {
    localStorage.setItem('jobs-group', on ? 'product' : '')
    setGroupedState(on)
  }
  const nav = useNavigate()
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued')
  const shown = jobs.filter((j) => jobMatches(j, f))
  const counts = tabCounts(jobs)
  // the edit page's prev/next walks this tab's edits in the order the list shows them
  const groups = grouped && !product ? groupByProduct(shown) : null
  const orderKey = (groups ? groups.flatMap((g) => g.jobs) : shown).map((j) => j.id).join(',')
  useEffect(() => {
    if (!isLoading) saveListOrder({ filter: f, ids: orderKey ? orderKey.split(',') : [] })
  }, [f, orderKey, isLoading])
  // "Select" mode: pick edits to redo together; only the ones shown count
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const nPicked = shown.filter((j) => picked.has(j.id)).length
  const endSelect = () => {
    setSelecting(false)
    setPicked(new Set())
  }
  const pickOf = (j: Job): Pick | undefined =>
    selecting ? { on: picked.has(j.id), toggle: () => setPicked((cur) => pickIds(cur, [j.id], !cur.has(j.id))) } : undefined

  return (
    <>
      <PageHeader
        title={t.jobs.title}
        sub={
          product
            ? t.jobs.subProduct(jobs.length, productName || t.jobs.thisProduct)
            : active.length
              ? t.jobs.subActive(active.length)
              : t.jobs.subAll(jobs.length)
        }
      >
        {role === 'owner' && <SetAccount jobs={shown} />}
        {!readOnly && (
          <Button size="sm" className="md:hidden" onClick={() => nav('/new')}>
            <Plus /> {t.jobs.newShort}
          </Button>
        )}
      </PageHeader>
      <Page>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SearchBox value={search} onChange={setSearch} placeholder={t.common.searchVideos} className="w-full md:w-72" />
          <DateRangePicker value={rangeChoice} onChange={setRangeChoice} presets={LIST_PRESETS} />
          {!readOnly && (
            // beside the date, not in the header: the owner's header is already full on phones
            <Button
              size="sm"
              variant={selecting ? 'default' : 'outline'}
              aria-pressed={selecting}
              className="ml-auto shrink-0"
              onClick={() => (selecting ? endSelect() : setSelecting(true))}
            >
              {selecting ? <X /> : <CheckSquare />}
              {selecting ? t.jobs.selectDone : t.jobs.select}
            </Button>
          )}
        </div>
        <div className="mb-4 flex items-center gap-2">
        <ScrollRow active={f} className="flex-1" innerClassName="gap-2">
          <ProductFilter product={product} name={productName} onChange={setProduct} />
          {JOB_FILTERS.map((k) => (
            <button
              key={k}
              data-active={f === k}
              onClick={() => setF(k)}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1 text-sm',
                f === k ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground',
              )}
            >
              {t.jobs.filters[k]}
              {` (${counts[k]})`}
            </button>
          ))}
        </ScrollRow>
          <AccountFilter value={acct} onChange={setAcct} label={t.jobs.account} className="w-36 shrink-0" />
          {!product && (
            <button
              onClick={() => setGrouped(!grouped)}
              aria-pressed={grouped}
              aria-label={t.jobs.groupByProduct}
              title={t.jobs.groupByProduct}
              className={cn('shrink-0 rounded-md border p-2 text-muted-foreground', grouped && 'border-primary bg-primary/10 text-foreground')}
            >
              <Package className="size-4" />
            </button>
          )}
          <div className="flex shrink-0 rounded-md border p-0.5">
            {(['list', 'grid'] as const).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                aria-label={v === 'list' ? t.jobs.listView : t.jobs.gridView}
                className={cn('rounded p-1.5 text-muted-foreground', view === v && 'bg-accent text-foreground')}
              >
                {v === 'list' ? <List className="size-4" /> : <LayoutGrid className="size-4" />}
              </button>
            ))}
          </div>
        </div>

        {selecting && (
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-3 py-2 text-sm">
            <SelectAll
              names={shown.map((j) => j.id)}
              picked={picked}
              onChange={(ids, on) => setPicked((cur) => pickIds(cur, ids, on))}
              label={nPicked ? t.jobs.nPicked(nPicked) : t.jobs.selectAll}
              aria={t.jobs.selectAll}
            />
            {nPicked > 0 ? (
              <button type="button" onClick={() => setPicked(new Set())} className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                {t.jobs.clearPicks}
              </button>
            ) : (
              <span className="text-xs text-muted-foreground">{t.jobs.selectHint}</span>
            )}
            <BulkRedo jobs={shown} picked={picked} n={nPicked} onDone={endSelect} />
          </div>
        )}

        {!isLoading && shown.length === 0 && (
          <Empty icon={<Clapperboard className="size-8" />} title={jobs.length ? t.jobs.nothingHere : filtering ? t.jobs.noMatch : t.jobs.noEdits}>
            {jobs.length === 0 && filtering && <p className="text-sm text-muted-foreground">{t.jobs.noMatchBody}</p>}
            {!readOnly && !(jobs.length === 0 && filtering) && (
              <Button onClick={() => nav('/new')}>
                <Plus /> {t.jobs.newEdit}
              </Button>
            )}
          </Empty>
        )}

        {groups ? (
          <div className="grid gap-6">
            {(groups || []).map((g) => (
              <section key={g.id ?? ''} aria-label={g.name || t.jobs.noProduct}>
                <div className="mb-2 flex items-center gap-2 text-sm">
                  <Package className="size-4 shrink-0 text-muted-foreground" />
                  {g.id ? (
                    <button type="button" onClick={() => setProduct(g.id)} className="truncate font-semibold hover:text-primary" title={t.jobs.onlyThisProduct}>
                      {g.name || g.id}
                    </button>
                  ) : (
                    <span className="truncate font-semibold text-muted-foreground">{t.jobs.noProduct}</span>
                  )}
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t.jobs.groupCount(g.jobs.length)}</span>
                </div>
                <JobList jobs={g.jobs} view={view} readOnly={readOnly} pickOf={pickOf} />
              </section>
            ))}
          </div>
        ) : (
          <JobList jobs={shown} view={view} readOnly={readOnly} pickOf={pickOf} />
        )}
      </Page>
    </>
  )
}

/** The edits as cards or as table rows. */
function JobList({ jobs, view, readOnly, pickOf }: { jobs: Job[]; view: 'grid' | 'list'; readOnly: boolean; pickOf: (j: Job) => Pick | undefined }) {
  const t = useT()
  if (view === 'grid')
    return (
      <div className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-3 @5xl/main:grid-cols-4">
        {jobs.map((j) => (
          <JobCard key={j.id} job={j} readOnly={readOnly} pick={pickOf(j)} />
        ))}
      </div>
    )
  if (!jobs.length) return null
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="hidden grid-cols-[48px_minmax(0,1fr)_120px_110px_70px_70px_80px_36px] gap-3 border-b px-3 py-2 text-xs text-muted-foreground @5xl/main:grid">
        <span />
        <span>{t.jobs.col.video}</span>
        <span>{t.jobs.col.status}</span>
        <span>{t.jobs.col.length}</span>
        <span>{t.jobs.col.cut}</span>
        <span>{t.jobs.col.size}</span>
        <span className="text-right">{t.jobs.col.created}</span>
      </div>
      <ul className="divide-y">
        {jobs.map((j) => (
          <JobRow key={j.id} job={j} readOnly={readOnly} pick={pickOf(j)} />
        ))}
      </ul>
    </div>
  )
}

function JobCard({ job, readOnly, pick }: { job: Job; readOnly?: boolean; pick?: Pick }) {
  const t = useT()
  const running = job.status === 'running'
  return (
    <JobLink
      readOnly={readOnly}
      pick={pick}
      to={`/jobs/${job.id}`}
      className={cn('group block overflow-hidden rounded-xl border bg-card transition hover:border-primary/60', pick?.on && 'border-primary')}
    >
      <div className="relative aspect-[9/16] w-full">
        <Thumb src={jobThumbUrl(job)} className="size-full" />
        <div className="absolute left-2 top-2">
          <StatusBadge job={job} />
        </div>
        <div className="absolute right-1.5 top-1.5">
          {pick ? (
            <span className="flex size-7 items-center justify-center rounded-md bg-black/55 backdrop-blur">
              <PickBox job={job} pick={pick} className="size-4" />
            </span>
          ) : (
            !readOnly && <JobActions job={job} overlay />
          )}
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
          <span className="truncate">{productLabel(job, t)}{job.account_name && ` · ${job.account_name}`}</span>
          <span className="shrink-0">{timeAgo(job.created)}</span>
        </p>
      </div>
    </JobLink>
  )
}

/** Owner: put the edits shown (after the filters) that have no account under one account; moving
 *  edits away from another account is opt-in and confirmed. A video with upload reports is refused. */
function SetAccount({ jobs }: { jobs: Job[] }) {
  const t = useT()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [account, setAccount] = useState('')
  const [alsoMove, setAlsoMove] = useState(false)
  const [busy, setBusy] = useState(false)
  const { todo, moving } = accountTargets(jobs, account, alsoMove)
  const blank = jobs.filter((j) => !j.account_id).length
  const run = async () => {
    if (!account || !todo.length) return
    if (moving && !confirm(t.jobs.moveAsk(moving))) return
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
    const parts = [t.jobs.nUpdated(ok)]
    if (refused) parts.push(t.jobs.nRefused(refused))
    if (other.length) parts.push(t.jobs.nFailed(other.length, other[0]))
    if (refused || other.length) toast.warning(parts.join(', '))
    else toast.success(parts.join(', '))
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        {/* icon only on phones: the owner's header has no room for the words there */}
        <Button size="sm" variant="outline" disabled={!jobs.length} aria-label={t.jobs.setAccount} title={t.jobs.setAccount}>
          <UserCog className="sm:hidden" />
          <span className="max-sm:hidden">{t.jobs.setAccount}</span>
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className="z-50 grid w-72 gap-2 rounded-lg border bg-popover p-3 text-popover-foreground shadow-m2">
          <p className="text-xs text-muted-foreground">
            {t.jobs.setAccountHelp(blank)}
          </p>
          <AccountSelect value={account} onChange={setAccount} disabled={busy} />
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={alsoMove} disabled={busy} onChange={(e) => setAlsoMove(e.target.checked)} />
            {t.jobs.alsoMove}
          </label>
          <Button size="sm" disabled={!account || busy || !todo.length} onClick={() => void run()}>
            {busy && <Loader2 className="animate-spin" />} {todo.length ? t.jobs.setAccountN(todo.length) : t.jobs.setAccount}
          </Button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

const KEEP_STYLE = '__keep'

/** "Redo N" in Select mode: queue the picked edits again from the step chosen (the same choices
 *  as one edit's menu), keeping each edit's style or switching all to one. Edits that are already
 *  running or queued, whose take was deleted, or that still need a product link are skipped and
 *  listed with the reason before anything is queued. */
function BulkRedo({ jobs, picked, n, onDone }: { jobs: Job[]; picked: ReadonlySet<string>; n: number; onDone: () => void }) {
  const t = useT()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState<RedoFrom>('rerender')
  const [style, setStyle] = useState(KEEP_STYLE)
  const [busy, setBusy] = useState(false)
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api.get<Template[]>('/api/templates'), enabled: open })
  const { todo, skipped } = redoPlan(jobs, picked)
  const name = (s: string) => (s === 'default' ? t.jobs.defaultStyle : s)
  const run = async () => {
    if (!todo.length) return
    setBusy(true)
    let ok = 0
    const other: string[] = []
    const queue = [...todo]
    const worker = async () => {
      for (let j = queue.shift(); j; j = queue.shift()) {
        try {
          await api.post<Job>(`/api/jobs/${j.id}/rerun`, { from_step: REDO_FROM[from], template: style === KEEP_STYLE ? j.template : style })
          ok++
        } catch (e) {
          other.push((e as Error).message)
        }
      }
    }
    await Promise.all([worker(), worker(), worker()])
    setBusy(false)
    setOpen(false)
    await qc.invalidateQueries({ queryKey: ['jobs'] })
    void qc.invalidateQueries({ queryKey: ['job'] })
    const parts = [t.jobs.nQueued(ok)]
    if (other.length) parts.push(t.jobs.nFailed(other.length, other[0]))
    if (other.length) toast.warning(parts.join(', '))
    else {
      toast.success(parts.join(', '))
      onDone() // on a failure the picks stay, to try again
    }
  }
  const opt = 'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-primary/10'
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <Button size="sm" className="ml-auto" disabled={!n} onClick={() => setOpen(true)}>
        <RotateCcw /> {t.jobs.redoN(n)}
      </Button>
      <DialogContent className="gap-3" aria-describedby={undefined}>
        <DialogTitle className="pr-8 text-lg font-semibold">{todo.length ? t.jobs.redoTitle(todo.length) : t.jobs.redoNone}</DialogTitle>
        {todo.length > 0 && (
          <>
            <fieldset className="grid gap-2" disabled={busy}>
              <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{t.jobs.redoFrom}</legend>
              {(['rerender', 'everything'] as const).map((k) => (
                <label key={k} className={opt}>
                  <input type="radio" name="redo-from" className="mt-1 accent-primary" checked={from === k} onChange={() => setFrom(k)} />
                  <span className="grid text-sm">
                    {k === 'rerender' ? t.jobs.rerender : t.jobs.redoAll}
                    <span className="text-xs text-muted-foreground">{k === 'rerender' ? t.jobs.rerenderBulkHint : t.jobs.redoAllHint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="grid gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">{t.jobs.redoStyle}</span>
              <Select value={style} onValueChange={setStyle} disabled={busy}>
                <SelectTrigger className="w-full" aria-label={t.jobs.redoStyle}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={KEEP_STYLE}>{t.jobs.keepStyle}</SelectItem>
                  {(templates.data || []).map((x) => (
                    <SelectItem key={x.name} value={x.name}>
                      {name(x.name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>
        )}
        {skipped.length > 0 && (
          <div className="rounded-lg bg-muted/60 px-3 py-2 text-xs">
            <p className="font-medium">{t.jobs.redoSkipped(skipped.length)}</p>
            <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto text-muted-foreground">
              {skipped.map(({ job, why }) => (
                <li key={job.id} className="flex gap-1.5">
                  <span className="min-w-0 truncate font-medium text-foreground">{jobTitle(job)}</span>
                  <span className="shrink-0">· {t.jobs.skipWhy[why]}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {todo.length > 0 && <p className="text-xs text-muted-foreground">{t.jobs.redoQueueNote}</p>}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="outline" disabled={busy}>{t.common.cancel}</Button>
          </DialogClose>
          {todo.length > 0 && (
            <Button disabled={busy} onClick={() => void run()}>
              {busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} {t.jobs.redoGo(todo.length)}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function productLabel(job: Job, t: Messages) {
  if (job.status === 'needs_product') return job.match_info?.guess?.name ? t.jobs.needsLinkFor(job.match_info.guess.name) : t.jobs.productLinkNeeded
  return job.product_name || (job.candidates ? t.jobs.matchingProduct : t.jobs.unknownProduct)
}

function JobRow({ job, readOnly, pick }: { job: Job; readOnly?: boolean; pick?: Pick }) {
  const t = useT()
  const st = job.stats
  const active = job.status === 'running' || job.status === 'queued'
  const length = st?.duration_in ? `${fmtSec(st.duration_in)} → ${fmtSec(st.duration_out)}` : '–'
  const extras = [
    st?.hook && t.jobs.hook,
    st?.zooms ? t.jobs.nZooms(st.zooms) : null,
    st?.review_fixes ? t.jobs.nReviewFixes(st.review_fixes) : null,
    job.template !== 'default' && job.template,
  ].filter(Boolean)
  return (
    <li>
      <JobLink
        readOnly={readOnly}
        pick={pick}
        to={`/jobs/${job.id}`}
        className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 hover:bg-accent/40 @5xl/main:grid-cols-[48px_minmax(0,1fr)_120px_110px_70px_70px_80px_36px]"
      >
        <span className="relative">
          <Thumb src={jobThumbUrl(job)} className="aspect-[9/16] w-12 rounded-md" />
          {pick && (
            <span className="absolute inset-0 flex items-center justify-center rounded-md bg-black/35">
              <PickBox job={job} pick={pick} className="size-5" />
            </span>
          )}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{jobTitle(job)}{job.video_id && <span className="ml-1.5 font-mono text-[10px] font-normal text-muted-foreground">{job.video_id}</span>}</p>
          <p className="truncate text-xs text-muted-foreground">{productLabel(job, t)}{job.account_name && ` · ${job.account_name}`}</p>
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
          {!readOnly && !pick && (
            <span className="@5xl/main:hidden">
              <JobActions job={job} />
            </span>
          )}
        </div>
        <span className="hidden font-mono text-xs tabular-nums @5xl/main:block">{length}</span>
        <span className="hidden font-mono text-xs tabular-nums text-muted-foreground @5xl/main:block">{st?.removed ? `-${fmtSec(st.removed)}` : '–'}</span>
        <span className="hidden font-mono text-xs tabular-nums text-muted-foreground @5xl/main:block">{st?.size_mb ? `${Math.round(st.size_mb)} MB` : '–'}</span>
        <span className="hidden text-right text-xs text-muted-foreground @5xl/main:block">{timeAgo(job.created)}</span>
        <span className="hidden justify-self-end @5xl/main:block">{!readOnly && !pick && <JobActions job={job} />}</span>
      </JobLink>
    </li>
  )
}

/** Stop a running/queued job; otherwise a menu to re-render, redo or delete it. */
function JobActions({ job, overlay }: { job: Job; overlay?: boolean }) {
  const t = useT()
  const isOwner = useMe().data?.role === 'owner' // deleting a job is owner only
  const qc = useQueryClient()
  const active = job.status === 'running' || job.status === 'queued'
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api.get<Template[]>('/api/templates'), enabled: !active })
  const done = () => qc.invalidateQueries({ queryKey: ['jobs'] })
  const fail = (e: Error) => toast.error(e.message)
  const stop = useMutation({
    mutationFn: () => api.post(`/api/jobs/${job.id}/cancel`),
    onSuccess: () => {
      toast.success(t.jobs.stopped(jobTitle(job)))
      done()
    },
    onError: fail,
  })
  const rerun = useMutation({
    mutationFn: (v: { from: string; template?: string }) => api.post<Job>(`/api/jobs/${job.id}/rerun`, { from_step: v.from, template: v.template ?? job.template }),
    onSuccess: () => {
      toast.success(t.jobs.queuedAgain(jobTitle(job)))
      qc.invalidateQueries({ queryKey: ['job', job.id] })
      done()
    },
    onError: fail,
  })
  const del = useMutation({
    mutationFn: () => api.del(`/api/jobs/${job.id}?files=true`),
    onSuccess: () => {
      toast.success(t.jobs.deleted(jobTitle(job)))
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
      <button type="button" title={t.jobs.stopThis} aria-label={t.jobs.stopThis} disabled={busy} onClick={(e) => (halt(e), stop.mutate())} className={cn(btn, 'hover:text-warn')}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Square className="size-3.5 fill-current" />}
      </button>
    )
  const canRedo = job.status !== 'needs_product'
  const others = (templates.data || []).filter((x) => x.name !== job.template)
  const item = 'flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent'
  const name = (s: string) => (s === 'default' ? t.jobs.defaultStyle : s)
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button type="button" title={t.jobs.redoOrDelete} aria-label={t.jobs.redoOrDelete} disabled={busy} onClick={halt} className={btn}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <MoreVertical className="size-4" />}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          onClick={(e) => e.stopPropagation()}
          className="z-50 min-w-56 rounded-md border bg-popover p-1 text-popover-foreground shadow-m1"
        >
          {canRedo && (
            <>
              <DropdownMenu.Item className={item} onSelect={() => rerun.mutate({ from: 'edl' })}>
                <RotateCcw className="size-4" />
                <span className="grid">
                  {t.jobs.rerender}
                  <span className="text-xs text-muted-foreground">{t.jobs.rerenderHint(name(job.template))}</span>
                </span>
              </DropdownMenu.Item>
              {others.length > 0 && (
                <DropdownMenu.Sub>
                  <DropdownMenu.SubTrigger className={item}>
                    <RotateCcw className="size-4" /> {t.jobs.rerenderWith}
                  </DropdownMenu.SubTrigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.SubContent onClick={(e) => e.stopPropagation()} className="z-50 min-w-40 rounded-md border bg-popover p-1 text-popover-foreground shadow-m1">
                      {others.map((x) => (
                        <DropdownMenu.Item key={x.name} className={item} onSelect={() => rerun.mutate({ from: 'edl', template: x.name })}>
                          {name(x.name)}
                        </DropdownMenu.Item>
                      ))}
                    </DropdownMenu.SubContent>
                  </DropdownMenu.Portal>
                </DropdownMenu.Sub>
              )}
              <DropdownMenu.Item className={item} onSelect={() => rerun.mutate({ from: 'transcribe' })}>
                <RotateCcw className="size-4" />
                <span className="grid">
                  {t.jobs.redoAll}
                  <span className="text-xs text-muted-foreground">{t.jobs.redoAllHint}</span>
                </span>
              </DropdownMenu.Item>
              {isOwner && <DropdownMenu.Separator className="-mx-1 my-1 h-px bg-border" />}
            </>
          )}
          {isOwner && (
            <DropdownMenu.Item
              className={cn(item, 'text-bad')}
              onSelect={() => {
                if (confirm(t.jobs.deleteAsk(jobTitle(job)))) del.mutate()
              }}
            >
              <Trash2 className="size-4" /> {t.common.delete}
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** "Product" filter: pick a product with the search box; the chip clears it. */
function ProductFilter({ product, name, onChange }: { product: string | null; name?: string | null; onChange: (id: string | null) => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  if (product)
    return (
      <span className="flex max-w-64 shrink-0 items-center gap-1.5 rounded-full border border-primary bg-primary/10 py-0.5 pr-1 pl-1 text-sm">
        <Thumb src={`/api/products/${product}/photo`} className="size-6 rounded-full" />
        <span className="truncate">{name || t.jobs.thisProductCap}</span>
        <button type="button" aria-label={t.jobs.showAllProducts} onClick={() => onChange(null)} className="rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </span>
    )
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button className="flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-sm text-muted-foreground hover:text-foreground">
          <Package className="size-3.5" /> {t.jobs.product}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} className="z-50 w-80 rounded-lg border bg-popover p-2 text-popover-foreground shadow-m2">
          <ProductSearch
            autoFocus
            placeholder={t.jobs.showVideosOf}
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
