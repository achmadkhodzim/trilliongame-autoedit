import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Clapperboard, Scissors, Download, ExternalLink, File as FileIcon, FileVideo, Folder, FolderOpen, LayoutGrid, List, Plus, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Empty, Page, PageHeader, StatusBadge } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, timeAgo, type Job } from '@/lib/api'
import { fmtDateTime, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

interface FileJob { id: string; status: Job['status']; step: string | null; progress: number; created: number; role: 'source' | 'output' | 'thumbnail' }
interface Entry { name: string; path: string; dir: boolean; files?: number; kind?: 'video' | 'image' | 'other'; size_mb?: number; modified?: number; jobs?: FileJob[] }
interface Listing { path: string; entries: Entry[] }

const raw = (p: string, download = false) => `/api/files/raw?path=${encodeURIComponent(p)}${download ? '&download=true' : ''}`
const thumb = (p: string) => `/api/files/thumb?path=${encodeURIComponent(p)}`

export default function Files() {
  const t = useT()
  const f = t.files
  const [sp, setSp] = useSearchParams()
  const path = sp.get('path') || ''
  const [q, setQ] = useState('')
  const [type, setType] = useState<'all' | 'video' | 'image'>('all')
  const [view, setViewState] = useState<'list' | 'grid'>(() => (localStorage.getItem('files.view') === 'grid' ? 'grid' : 'list'))
  const setView = (v: 'list' | 'grid') => {
    localStorage.setItem('files.view', v)
    setViewState(v)
  }
  const nav = useNavigate()
  const list = useQuery({
    queryKey: ['files', path],
    queryFn: () => api.get<Listing>(`/api/files?path=${encodeURIComponent(path)}`),
    refetchInterval: (qq) => ((qq.state.data?.entries || []).some((e) => e.jobs?.some((j) => j.status === 'running' || j.status === 'queued')) ? 2000 : 10000),
  })
  const go = (p: string) => {
    setQ('')
    setSp(p ? { path: p } : {})
  }
  const crumbs = path ? path.split('/') : []
  const entries = (list.data?.entries || []).filter(
    (e) => (!q || e.name.toLowerCase().includes(q.toLowerCase())) && (type === 'all' || e.dir || e.kind === type),
  )
  // Raw takes directly in input/ can be sent to New edit (one or many).
  const selectable = path === 'input'
  const editable = selectable ? entries.filter((e) => !e.dir && e.kind === 'video') : []
  const [sel, setSel] = useState<Set<string>>(new Set())
  useEffect(() => setSel(new Set()), [path])
  const toggle = (n: string) =>
    setSel((prev) => {
      const next = new Set(prev)
      if (next.has(n)) next.delete(n)
      else next.add(n)
      return next
    })
  const allOn = editable.length > 0 && editable.every((e) => sel.has(e.name))
  const toggleAll = () => setSel(allOn ? new Set() : new Set(editable.map((e) => e.name)))
  const unedited = editable.filter((e) => !(e.jobs || []).some((j) => j.role === 'source'))
  const edit = (names: string[]) => nav('/new', { state: { videos: names } })
  const files = entries.filter((e) => !e.dir)
  const [preview, setPreview] = useState<string | null>(null)
  const pi = files.findIndex((e) => e.path === preview)

  return (
    <>
      <PageHeader title={f.title} sub={f.sub} />
      <Page className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <nav className="flex flex-wrap items-center gap-1 text-sm">
          <button onClick={() => go('')} className={cn('rounded px-1.5 py-0.5 hover:bg-accent', !path && 'font-semibold')}>
            {f.media}
          </button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              <ChevronRight className="size-3.5 text-muted-foreground" />
              <button
                onClick={() => go(crumbs.slice(0, i + 1).join('/'))}
                className={cn('rounded px-1.5 py-0.5 hover:bg-accent', i === crumbs.length - 1 && 'font-semibold')}
              >
                {c}
              </button>
            </span>
          ))}
        </nav>

        {path && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={f.searchFiles} className="pl-8" />
            </div>
            <div className="flex rounded-md border p-0.5 text-sm">
              {(['all', 'video', 'image'] as const).map((k) => (
                <button key={k} onClick={() => setType(k)} className={cn('rounded px-2.5 py-1 text-muted-foreground', type === k && 'bg-accent text-foreground')}>
                  {k === 'all' ? t.common.all : f.type[k]}
                </button>
              ))}
            </div>
            <div className="flex rounded-md border p-0.5">
              {([['list', List, f.viewList], ['grid', LayoutGrid, f.viewGrid]] as const).map(([v, Icon, label]) => (
                <button key={v} onClick={() => setView(v)} title={label} aria-label={label} className={cn('rounded px-2 py-1 text-muted-foreground', view === v && 'bg-accent text-foreground')}>
                  <Icon className="size-4" />
                </button>
              ))}
            </div>
          </div>
        )}

        {selectable && editable.length > 0 && (
          <div className="sticky top-16 z-20 flex flex-wrap items-center gap-2 rounded-lg border bg-background/95 px-3 py-2 backdrop-blur">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={allOn} onChange={toggleAll} />
              {f.selectAll}
            </label>
            {unedited.length > 0 && unedited.length < editable.length && (
              <button className="text-xs text-primary hover:underline" onClick={() => setSel(new Set(unedited.map((e) => e.name)))}>
                {f.selectNotEdited(unedited.length)}
              </button>
            )}
            <span className="ml-auto text-xs text-muted-foreground">{sel.size ? f.selected(sel.size) : f.pickToEdit}</span>
            {sel.size > 0 && (
              <>
                <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>
                  {f.clear}
                </Button>
                <Button size="sm" onClick={() => edit([...sel])}>
                  <Scissors /> {f.editVideos(sel.size)}
                </Button>
              </>
            )}
          </div>
        )}

        {list.error && <p className="text-sm text-bad">{(list.error as Error).message}</p>}
        {!list.isLoading && !list.error && entries.length === 0 && (
          <Empty icon={<FolderOpen className="size-8" />} title={q ? f.noMatch : f.emptyFolder} />
        )}

        {entries.length > 0 && path && view === 'grid' && (
          <ul className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-3 @3xl/main:grid-cols-4 @7xl/main:grid-cols-6">
            {entries.map((e) =>
              e.dir ? (
                <li key={e.path}>
                  <button onClick={() => go(e.path)} className="grid w-full justify-items-center gap-1.5 rounded-xl border bg-card p-3 text-center hover:bg-accent/40">
                    <span className="flex aspect-[3/4] w-full items-center justify-center rounded-lg bg-muted">
                      <Folder className="size-12 text-primary" />
                    </span>
                    <span className="w-full truncate text-sm font-medium">{e.name}</span>
                    <span className="text-xs text-muted-foreground">{f.nFiles(e.files ?? 0)}</span>
                  </button>
                </li>
              ) : (
                <FileTile
                  key={e.path}
                  e={e}
                  canEdit={selectable && e.kind === 'video'}
                  checked={sel.has(e.name)}
                  onCheck={() => toggle(e.name)}
                  onEdit={() => edit([e.name])}
                  onOpen={() => setPreview(e.path)}
                />
              ),
            )}
          </ul>
        )}

        {entries.length > 0 && (!path || view === 'list') && (
          <div className="overflow-hidden rounded-xl border bg-card">
            {path && (
              <div className={cn('hidden gap-3 border-b px-3 py-2 text-xs text-muted-foreground @5xl/main:grid', selectable ? 'grid-cols-[20px_40px_minmax(0,1fr)_160px_80px_90px_150px]' : 'grid-cols-[40px_minmax(0,1fr)_160px_80px_90px_96px]')}>
                {selectable && <span />}
                <span />
                <span>{f.colName}</span>
                <span>{f.colJob}</span>
                <span className="text-right">{f.colSize}</span>
                <span className="text-right">{f.colModified}</span>
                <span />
              </div>
            )}
            <ul className="divide-y">
              {entries.map((e) =>
                e.dir ? (
                  <li key={e.path}>
                    <button onClick={() => go(e.path)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-accent/40">
                      <Folder className="size-5 shrink-0 text-primary" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{e.name}</span>
                        {!path && f.folderNote[e.name] && <span className="block text-xs text-muted-foreground">{f.folderNote[e.name]}</span>}
                      </span>
                      <span className="text-xs text-muted-foreground">{f.nFiles(e.files ?? 0)}</span>
                      <ChevronRight className="size-4 text-muted-foreground" />
                    </button>
                  </li>
                ) : (
                  <FileRow
                    key={e.path}
                    e={e}
                    selectable={selectable}
                    canEdit={selectable && e.kind === 'video'}
                    checked={sel.has(e.name)}
                    onCheck={() => toggle(e.name)}
                    onEdit={() => edit([e.name])}
                    onOpen={() => setPreview(e.path)}
                  />
                ),
              )}
            </ul>
          </div>
        )}
      </Page>
      <PreviewDialog
        e={pi >= 0 ? files[pi] : null}
        onClose={() => setPreview(null)}
        onPrev={pi > 0 ? () => setPreview(files[pi - 1].path) : undefined}
        onNext={pi >= 0 && pi < files.length - 1 ? () => setPreview(files[pi + 1].path) : undefined}
        onEdit={(n) => edit([n])}
      />
    </>
  )
}

function PreviewDialog({ e, onClose, onPrev, onNext, onEdit }: { e: Entry | null; onClose: () => void; onPrev?: () => void; onNext?: () => void; onEdit: (name: string) => void }) {
  const t = useT()
  const f = t.files
  const [err, setErr] = useState(false)
  useEffect(() => setErr(false), [e?.path])
  useEffect(() => {
    const k = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.tagName === 'VIDEO') return
      if (ev.key === 'ArrowLeft' && onPrev) onPrev()
      if (ev.key === 'ArrowRight' && onNext) onNext()
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onPrev, onNext])
  const jobs = e?.jobs || []
  const canEdit = !!e && e.kind === 'video' && e.path.split('/').length === 2 && e.path.startsWith('input/')
  return (
    <Dialog open={!!e} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] gap-3 overflow-y-auto p-4 sm:max-w-3xl">
        {e && (
          <>
            <DialogTitle className="truncate pr-8 text-base">{e.name}</DialogTitle>
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
              <div className="flex min-h-48 items-center justify-center overflow-hidden rounded-lg bg-black">
                {e.kind === 'video' && !err && (
                  <video key={e.path} src={raw(e.path)} poster={thumb(e.path)} controls autoPlay playsInline className="max-h-[70dvh] w-full" onError={() => setErr(true)} />
                )}
                {e.kind === 'video' && err && (
                  <div className="grid justify-items-center gap-2 p-6 text-center text-sm text-muted-foreground">
                    <img src={thumb(e.path)} alt="" className="max-h-60 rounded" />
                    {f.cantPlay}
                  </div>
                )}
                {e.kind === 'image' && <img src={raw(e.path)} alt="" className="max-h-[70dvh] object-contain" />}
                {e.kind === 'other' && <FileIcon className="m-10 size-10 text-muted-foreground" />}
              </div>
              <div className="grid content-start gap-3 text-sm">
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted-foreground">{f.size}</dt>
                  <dd className="font-mono">{e.size_mb} MB</dd>
                  <dt className="text-muted-foreground">{f.modified}</dt>
                  <dd>{e.modified ? fmtDateTime(e.modified) : '–'}</dd>
                  <dt className="text-muted-foreground">{f.folder}</dt>
                  <dd className="truncate">{e.path.split('/').slice(0, -1).join('/')}</dd>
                </dl>
                <div className="grid gap-1.5">
                  <p className="text-xs font-medium">{f.jobs}</p>
                  {jobs.length ? (
                    jobs.map((j, i) => (
                      <Link key={`${j.id}-${i}`} to={`/jobs/${j.id}`} className="flex items-center gap-2 rounded-md border px-2 py-1.5 hover:bg-accent/40">
                        <StatusBadge job={j as unknown as Job} />
                        <span className="text-xs text-muted-foreground">{f.role[j.role] ?? j.role}</span>
                        <span className="ml-auto text-xs text-muted-foreground">{timeAgo(j.created)}</span>
                      </Link>
                    ))
                  ) : (
                    <p className="text-xs text-muted-foreground">{canEdit ? f.notEditedYet : f.noJobUses}</p>
                  )}
                </div>
                <div className="grid gap-1.5">
                  {canEdit && (
                    <Button size="sm" onClick={() => onEdit(e.name)}>
                      <Scissors /> {f.editThis}
                    </Button>
                  )}
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="outline" className="flex-1" asChild>
                      <a href={raw(e.path)} target="_blank" rel="noreferrer"><ExternalLink /> {t.common.open}</a>
                    </Button>
                    <Button size="sm" variant="outline" className="flex-1" asChild>
                      <a href={raw(e.path, true)}><Download /> {t.common.download}</a>
                    </Button>
                  </div>
                </div>
              </div>
            </div>
            <div className="flex justify-between">
              <Button size="sm" variant="ghost" disabled={!onPrev} onClick={onPrev}>
                <ChevronLeft /> {f.previous}
              </Button>
              <Button size="sm" variant="ghost" disabled={!onNext} onClick={onNext}>
                {f.next} <ChevronRight />
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function VideoThumb({ path }: { path: string }) {
  const [bad, setBad] = useState(false)
  if (bad) return <FileVideo className="size-5 text-muted-foreground" />
  return <img src={thumb(path)} alt="" loading="lazy" className="size-full object-cover" onError={() => setBad(true)} />
}

function FileRow({ e, selectable, canEdit, checked, onCheck, onEdit, onOpen }: { e: Entry; selectable: boolean; canEdit: boolean; checked: boolean; onCheck: () => void; onEdit: () => void; onOpen: () => void }) {
  const t = useT()
  const f = t.files
  const onNew = onEdit
  const jobs = e.jobs || []
  const latest = jobs[0]
  const isInput = e.path.startsWith('input/')
  return (
    <li
      className={cn(
        'grid items-center gap-3 px-3 py-2',
        selectable ? 'grid-cols-[20px_40px_minmax(0,1fr)_auto] @5xl/main:grid-cols-[20px_40px_minmax(0,1fr)_160px_80px_90px_150px]' : 'grid-cols-[40px_minmax(0,1fr)_auto] @5xl/main:grid-cols-[40px_minmax(0,1fr)_160px_80px_90px_96px]',
        checked && 'bg-primary/5',
      )}
    >
      {selectable && (canEdit ? <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={checked} onChange={onCheck} aria-label={f.selectName(e.name)} /> : <span />)}
      <button onClick={onOpen} title={f.preview} className="flex size-10 items-center justify-center overflow-hidden rounded-md bg-muted ring-primary hover:ring-2">
        {e.kind === 'image' ? (
          <img src={raw(e.path)} alt="" loading="lazy" className="size-full object-cover" />
        ) : e.kind === 'video' ? (
          <VideoThumb path={e.path} />
        ) : (
          <FileIcon className="size-5 text-muted-foreground" />
        )}
      </button>
      <div className="min-w-0">
        <button onClick={onOpen} className="block max-w-full truncate text-left text-sm font-medium hover:underline" title={f.previewName(e.name)}>
          {e.name}
        </button>
        <p className="truncate text-xs text-muted-foreground @5xl/main:hidden">
          {e.size_mb} MB · {e.modified ? timeAgo(e.modified) : ''}
        </p>
        <div className="mt-1 @5xl/main:hidden">
          <JobCell jobs={jobs} isInput={isInput} onNew={onNew} />
        </div>
      </div>
      <div className="hidden @5xl/main:block">
        <JobCell jobs={jobs} isInput={isInput} onNew={onNew} />
      </div>
      <span className="hidden text-right font-mono text-xs tabular-nums text-muted-foreground @5xl/main:block">{e.size_mb} MB</span>
      <span className="hidden text-right text-xs text-muted-foreground @5xl/main:block">{e.modified ? timeAgo(e.modified) : ''}</span>
      <div className="flex items-center justify-end gap-1">
        {canEdit && (
          <Button size="sm" variant="outline" className="h-7 px-2" onClick={onEdit} title={f.editThis}>
            <Scissors /> <span className="hidden @2xl/main:inline">{f.edit}</span>
          </Button>
        )}
        {latest && (
          <Link to={`/jobs/${latest.id}`} className="hidden rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground @2xl/main:block" title={f.openJob}>
            <Clapperboard className="size-4" />
          </Link>
        )}
        <a href={raw(e.path)} target="_blank" rel="noreferrer" className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" title={t.common.open}>
          <ExternalLink className="size-4" />
        </a>
        <a href={raw(e.path, true)} className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" title={t.common.download}>
          <Download className="size-4" />
        </a>
      </div>
    </li>
  )
}

function FileTile({ e, canEdit, checked, onCheck, onEdit, onOpen }: { e: Entry; canEdit: boolean; checked: boolean; onCheck: () => void; onEdit: () => void; onOpen: () => void }) {
  const t = useT()
  const f = t.files
  const jobs = e.jobs || []
  const latest = jobs[0]
  return (
    <li className={cn('grid content-start gap-1.5 rounded-xl border bg-card p-1.5', checked && 'border-primary bg-primary/5 ring-1 ring-primary')}>
      <div className="relative">
        <button onClick={onOpen} title={f.previewName(e.name)} className="flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-lg bg-muted ring-primary hover:ring-2">
          {e.kind === 'image' ? (
            <img src={raw(e.path)} alt="" loading="lazy" className="size-full object-cover" />
          ) : e.kind === 'video' ? (
            <VideoThumb path={e.path} />
          ) : (
            <FileIcon className="size-10 text-muted-foreground" />
          )}
        </button>
        {canEdit && (
          <label className="absolute left-1.5 top-1.5 flex size-7 cursor-pointer items-center justify-center rounded-md bg-black/55 backdrop-blur">
            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={checked} onChange={onCheck} aria-label={f.selectName(e.name)} />
          </label>
        )}
        {e.kind === 'video' && <FileVideo className="pointer-events-none absolute bottom-1.5 right-1.5 size-4 text-white drop-shadow" />}
      </div>
      <div className="min-w-0 px-0.5">
        <button onClick={onOpen} className="block w-full truncate text-left text-sm font-medium hover:underline" title={e.name}>
          {e.name}
        </button>
        <p className="truncate text-xs text-muted-foreground">
          {e.size_mb} MB · {e.modified ? timeAgo(e.modified) : ''}
        </p>
      </div>
      <div className="flex min-h-7 items-center gap-1 px-0.5">
        <div className="min-w-0 flex-1">
          <JobCell jobs={jobs} isInput={e.path.startsWith('input/')} onNew={onEdit} />
        </div>
        {canEdit && (
          <Button size="sm" variant="outline" className="h-7 px-2" onClick={onEdit} title={f.editThis}>
            <Scissors />
          </Button>
        )}
        {latest && (
          <Link to={`/jobs/${latest.id}`} className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" title={f.openJob}>
            <Clapperboard className="size-4" />
          </Link>
        )}
        <a href={raw(e.path, true)} className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" title={t.common.download}>
          <Download className="size-4" />
        </a>
      </div>
    </li>
  )
}

function JobCell({ jobs, isInput, onNew }: { jobs: FileJob[]; isInput: boolean; onNew: () => void }) {
  const f = useT().files
  if (!jobs.length)
    return isInput ? (
      <button onClick={onNew} className="flex items-center gap-1 text-xs text-primary hover:underline">
        <Plus className="size-3" /> {f.notEditedYet}
      </button>
    ) : (
      <span className="text-xs text-muted-foreground">{f.noJob}</span>
    )
  const j = jobs[0]
  return (
    <Link to={`/jobs/${j.id}`} className="flex items-center gap-1.5" title={f.jobsUse(jobs.length)}>
      <StatusBadge job={j as unknown as Job} />
      {jobs.length > 1 && <span className="text-xs text-muted-foreground">+{jobs.length - 1}</span>}
      {j.role !== 'source' && <span className="text-[11px] text-muted-foreground">{f.role[j.role] ?? j.role}</span>}
    </Link>
  )
}
