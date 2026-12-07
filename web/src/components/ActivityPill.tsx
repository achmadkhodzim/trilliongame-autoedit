// Top bar, next to the bell: what is going on right now (the edit being made, the queue, redo
// notes being read, product links being added, cover titles being written), and the last few
// finished tasks. Shows "Idle" when nothing runs.
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, CircleDot, FileText, Info, Link2, ListOrdered, Loader2, Type, XCircle } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useNow } from '@/components/jobActivity'
import { api, fmtSec, stepLabel, timeAgo } from '@/lib/api'
import { useLang, useT } from '@/lib/i18n'
import { eventText } from '@/lib/serverText'
import type { TaskEvent } from '@/lib/taskAlerts'

interface Activity {
  running: { id: string; video: string; product: string | null; step: string | null; progress: number; started: number | null }[]
  queued: number
  notes: { id: string; video: string }[]
  imports: number
  titles: number
  parallel?: number
}

export function ActivityPill() {
  const T = useT()
  const lang = useLang()
  const t = T.shell.activity
  const [open, setOpen] = useState(false)
  const { data } = useQuery({
    queryKey: ['activity'],
    queryFn: () => api.get<Activity>('/api/activity'),
    refetchInterval: (q) => (busy(q.state.data) ? 2000 : 5000),
  })
  // same list as the bell (one request for both)
  const recent = useQuery({ queryKey: ['events-recent'], queryFn: () => api.get<TaskEvent[]>('/api/events/recent?limit=30'), refetchInterval: 30000 })
  const last = (recent.data || []).slice(0, 5).map((e) => ({ ...e, ...eventText(e, lang) })) // in the reader's language
  if (!data) return null
  const on = busy(data)
  const job = data.running[0]
  const others = data.queued + data.notes.length + (data.imports ? 1 : 0) + (data.titles ? 1 : 0) + Math.max(0, data.running.length - 1)
  const label = job
    ? job.video
    : data.notes.length
      ? t.readingNote
      : data.imports
        ? t.productLinks(data.imports)
        : data.titles
          ? t.coverTitles(data.titles)
          : t.editsQueued(data.queued)
  const step = job ? stepLabel(job.step, T.common.working) : null

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        {!on ? (
          <button
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label={t.idleAria}
            title={t.idleTitle}
          >
            <CircleDot className="size-3.5" />
            <span className="hidden @xl/main:inline">{t.idle}</span>
          </button>
        ) : (
        <button
          className="flex h-8 min-w-0 max-w-[11rem] shrink items-center gap-1.5 rounded-full border border-run/30 bg-run/10 pl-2.5 pr-2 text-xs text-run hover:bg-run/20 @3xl/main:max-w-[20rem]"
          aria-label={t.runningAria}
        >
          <Loader2 className="size-3.5 shrink-0 animate-spin" />
          <span className="truncate font-medium">{label}</span>
          {step && <span className="hidden shrink-0 text-run/80 @3xl/main:inline">· {step}</span>}
          {job && job.progress > 0 && <span className="hidden shrink-0 font-mono tabular-nums @3xl/main:inline">{Math.round(job.progress * 100)}%</span>}
          {others > 0 && <span className="shrink-0 rounded-full bg-run/20 px-1.5 font-mono text-[10px] tabular-nums">+{others}</span>}
        </button>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={8} className="z-50 w-80 max-w-[calc(100vw-1rem)] rounded-lg border bg-popover p-1 text-popover-foreground shadow-m2">
          <p className="px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground">{t.runningNow}</p>
          {!on && <p className="px-3 pb-2 text-sm text-muted-foreground">{t.nothingRunning}</p>}
          {data.running.map((j) => (
            <RunningRow key={j.id} job={j} onPick={() => setOpen(false)} />
          ))}
          {data.notes.map((n) => (
            <Row key={n.id} to={`/jobs/${n.id}?tab=redo`} icon={<FileText className="size-4" />} onPick={() => setOpen(false)} title={t.readingYourNote} sub={n.video} spin />
          ))}
          {data.imports > 0 && <Row to="/products" icon={<Link2 className="size-4" />} onPick={() => setOpen(false)} title={t.addingLinks(data.imports)} sub={T.shell.nav.products} spin />}
          {data.titles > 0 && <Row to="/products" icon={<Type className="size-4" />} onPick={() => setOpen(false)} title={t.writingTitles(data.titles)} sub={T.shell.nav.products} spin />}
          {data.queued > 0 && <Row to="/jobs?filter=active" icon={<ListOrdered className="size-4" />} onPick={() => setOpen(false)} title={t.waiting(data.queued)} sub={t.atOnce(data.parallel ?? 1)} />}
          <div className="mt-1 border-t pt-1">
            <p className="px-3 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">{t.lastFinished}</p>
            {last.length === 0 && <p className="px-3 pb-2 text-sm text-muted-foreground">{t.nothingYet}</p>}
            {last.map((e) => (
              <Row
                key={e.id}
                to={e.link || '/'}
                icon={DONE_ICON[e.level] || DONE_ICON.info}
                onPick={() => setOpen(false)}
                title={e.title}
                sub={e.body}
                right={timeAgo(e.t)}
              />
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function busy(a?: Activity) {
  return !!a && (a.running.length > 0 || a.queued > 0 || a.notes.length > 0 || a.imports > 0 || a.titles > 0)
}

function RunningRow({ job, onPick }: { job: Activity['running'][number]; onPick: () => void }) {
  const now = useNow(1000)
  const working = useT().common.working
  return (
    <Link to={`/jobs/${job.id}`} onClick={onPick} className="grid grid-cols-[minmax(0,1fr)] gap-1.5 rounded-md px-3 py-2 hover:bg-accent">
      <span className="flex min-w-0 items-center gap-2 text-sm">
        <Loader2 className="size-4 shrink-0 animate-spin text-run" />
        <span className="min-w-0 flex-1 truncate font-medium">
          {job.video}
          {job.product && <span className="font-normal text-muted-foreground"> · {job.product}</span>}
        </span>
        {job.started && <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">{fmtSec(now - job.started)}</span>}
      </span>
      <span className="flex min-w-0 items-center gap-2 pl-6 text-xs text-muted-foreground">
        <span className="shrink-0">{stepLabel(job.step, working)}</span>
        <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
          <span className="block h-full rounded-full bg-run transition-[width]" style={{ width: `${Math.round(job.progress * 100)}%` }} />
        </span>
        <span className="w-8 shrink-0 text-right font-mono tabular-nums">{Math.round(job.progress * 100)}%</span>
      </span>
    </Link>
  )
}

const DONE_ICON: Record<string, ReactNode> = {
  success: <CheckCircle2 className="size-4 text-ok" />,
  error: <XCircle className="size-4 text-bad" />,
  warning: <AlertTriangle className="size-4 text-warn" />,
  info: <Info className="size-4" />,
}

function Row({ to, icon, title, sub, spin, right, onPick }: { to: string; icon: ReactNode; title: string; sub: string; spin?: boolean; right?: string; onPick: () => void }) {
  return (
    <Link to={to} onClick={onPick} className="flex items-center gap-2 rounded-md px-3 py-2 hover:bg-accent">
      <span className="shrink-0 text-muted-foreground">{spin ? <Loader2 className="size-4 animate-spin text-run" /> : icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{sub}</span>
      </span>
      {right && <span className="shrink-0 self-start text-[11px] text-muted-foreground">{right}</span>}
    </Link>
  )
}
