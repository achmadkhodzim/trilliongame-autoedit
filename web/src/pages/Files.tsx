import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Clapperboard, Download, ExternalLink, File as FileIcon, FileVideo, Folder, FolderOpen, Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Empty, Page, PageHeader, StatusBadge } from '@/components/common'
import { Input } from '@/components/ui/input'
import { api, timeAgo, type Job } from '@/lib/api'
import { cn } from '@/lib/utils'

interface FileJob { id: string; status: Job['status']; step: string | null; progress: number; created: number; role: 'source' | 'output' | 'thumbnail' }
interface Entry { name: string; path: string; dir: boolean; files?: number; kind?: 'video' | 'image' | 'other'; size_mb?: number; modified?: number; jobs?: FileJob[] }
interface Listing { path: string; entries: Entry[] }

const FOLDER_NOTE: Record<string, string> = {
  input: 'Raw takes to edit',
  output: 'Finished videos and thumbnails',
  inbox: 'Drop folder',
  reference: 'Reference edits and covers',
}

const raw = (p: string, download = false) => `/api/files/raw?path=${encodeURIComponent(p)}${download ? '&download=true' : ''}`

export default function Files() {
  const [sp, setSp] = useSearchParams()
  const path = sp.get('path') || ''
  const [q, setQ] = useState('')
  const [type, setType] = useState<'all' | 'video' | 'image'>('all')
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

  return (
    <>
      <PageHeader title="Files" sub="Your media folders and which jobs use each file" />
      <Page className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <nav className="flex flex-wrap items-center gap-1 text-sm">
          <button onClick={() => go('')} className={cn('rounded px-1.5 py-0.5 hover:bg-accent', !path && 'font-semibold')}>
            Media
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
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files" className="pl-8" />
            </div>
            <div className="flex rounded-md border p-0.5 text-sm">
              {(['all', 'video', 'image'] as const).map((t) => (
                <button key={t} onClick={() => setType(t)} className={cn('rounded px-2.5 py-1 capitalize text-muted-foreground', type === t && 'bg-accent text-foreground')}>
                  {t === 'all' ? 'All' : `${t}s`}
                </button>
              ))}
            </div>
          </div>
        )}

        {list.error && <p className="text-sm text-bad">{(list.error as Error).message}</p>}
        {!list.isLoading && !list.error && entries.length === 0 && (
          <Empty icon={<FolderOpen className="size-8" />} title={q ? 'No matching files' : 'This folder is empty'} />
        )}

        {entries.length > 0 && (
          <div className="overflow-hidden rounded-xl border bg-card">
            {path && (
              <div className="hidden grid-cols-[40px_minmax(0,1fr)_160px_80px_90px_96px] gap-3 border-b px-3 py-2 text-xs text-muted-foreground lg:grid">
                <span />
                <span>Name</span>
                <span>Job</span>
                <span className="text-right">Size</span>
                <span className="text-right">Modified</span>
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
                        {!path && FOLDER_NOTE[e.name] && <span className="block text-xs text-muted-foreground">{FOLDER_NOTE[e.name]}</span>}
                      </span>
                      <span className="text-xs text-muted-foreground">{e.files} files</span>
                      <ChevronRight className="size-4 text-muted-foreground" />
                    </button>
                  </li>
                ) : (
                  <FileRow key={e.path} e={e} onNew={() => nav('/new')} />
                ),
              )}
            </ul>
          </div>
        )}
      </Page>
    </>
  )
}

function FileRow({ e, onNew }: { e: Entry; onNew: () => void }) {
  const jobs = e.jobs || []
  const latest = jobs[0]
  const isInput = e.path.startsWith('input/')
  return (
    <li className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 lg:grid-cols-[40px_minmax(0,1fr)_160px_80px_90px_96px]">
      <div className="flex size-10 items-center justify-center overflow-hidden rounded-md bg-muted">
        {e.kind === 'image' ? (
          <img src={raw(e.path)} alt="" loading="lazy" className="size-full object-cover" />
        ) : e.kind === 'video' ? (
          <FileVideo className="size-5 text-muted-foreground" />
        ) : (
          <FileIcon className="size-5 text-muted-foreground" />
        )}
      </div>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium" title={e.name}>{e.name}</p>
        <p className="truncate text-xs text-muted-foreground lg:hidden">
          {e.size_mb} MB · {e.modified ? timeAgo(e.modified) : ''}
        </p>
        <div className="mt-1 lg:hidden">
          <JobCell jobs={jobs} isInput={isInput} onNew={onNew} />
        </div>
      </div>
      <div className="hidden lg:block">
        <JobCell jobs={jobs} isInput={isInput} onNew={onNew} />
      </div>
      <span className="hidden text-right font-mono text-xs tabular-nums text-muted-foreground lg:block">{e.size_mb} MB</span>
      <span className="hidden text-right text-xs text-muted-foreground lg:block">{e.modified ? timeAgo(e.modified) : ''}</span>
      <div className="flex justify-end gap-1">
        {latest && (
          <Link to={`/jobs/${latest.id}`} className="hidden rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground sm:block" title="Open job">
            <Clapperboard className="size-4" />
          </Link>
        )}
        <a href={raw(e.path)} target="_blank" rel="noreferrer" className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" title="Open">
          <ExternalLink className="size-4" />
        </a>
        <a href={raw(e.path, true)} className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" title="Download">
          <Download className="size-4" />
        </a>
      </div>
    </li>
  )
}

function JobCell({ jobs, isInput, onNew }: { jobs: FileJob[]; isInput: boolean; onNew: () => void }) {
  if (!jobs.length)
    return isInput ? (
      <button onClick={onNew} className="flex items-center gap-1 text-xs text-primary hover:underline">
        <Plus className="size-3" /> Not edited yet
      </button>
    ) : (
      <span className="text-xs text-muted-foreground">No job</span>
    )
  const j = jobs[0]
  return (
    <Link to={`/jobs/${j.id}`} className="flex items-center gap-1.5" title={`${jobs.length} job(s) use this file`}>
      <StatusBadge job={j as unknown as Job} />
      {jobs.length > 1 && <span className="text-xs text-muted-foreground">+{jobs.length - 1}</span>}
      {j.role !== 'source' && <span className="text-[11px] text-muted-foreground">{j.role}</span>}
    </Link>
  )
}
