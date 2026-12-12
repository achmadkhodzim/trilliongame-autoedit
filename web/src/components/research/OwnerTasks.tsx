import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ExternalLink, Loader2, Target, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Empty, Thumb } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Switch } from '@/components/ui/switch'
import { accountParam, useActiveAccount } from '@/lib/activeAccount'
import { api, type LinkTask } from '@/lib/api'
import { fmtDate, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** Every task the owner made, open ones first, with the target to change and a delete. */
export function OwnerTasks() {
  const r = useT().research
  const [active] = useActiveAccount()
  const account = accountParam(active)
  const [showDone, setShowDone] = useState(false)
  const q = useQuery({
    queryKey: ['tasks', account, true],
    queryFn: () => api.get<LinkTask[]>(`/api/tasks?done=1${account ? `&account=${encodeURIComponent(account)}` : ''}`),
  })
  const rows = q.data ?? []
  const open = rows.filter((x) => !x.done)
  const done = rows.filter((x) => x.done)
  if (q.isLoading) return <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" />
  if (!rows.length)
    return (
      <Empty icon={<Target className="size-8" />} title={r.tasksEmpty}>
        <p className="text-sm text-muted-foreground">{r.tasksEmptyHint}</p>
      </Empty>
    )
  return (
    <div className="grid gap-4">
      <section className="grid gap-2">
        <h2 className="text-sm font-medium">{r.open} · {open.length}</h2>
        {open.map((x) => <TaskItem key={x.id} task={x} />)}
      </section>
      {done.length > 0 && (
        <section className="grid gap-2">
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium md:min-h-0">
            <Switch checked={showDone} onCheckedChange={setShowDone} />
            {r.showDone} · {done.length}
          </label>
          {showDone && done.map((x) => <TaskItem key={x.id} task={x} />)}
        </section>
      )}
    </div>
  )
}

function TaskItem({ task }: { task: LinkTask }) {
  const t = useT()
  const r = t.research
  const qc = useQueryClient()
  const [target, setTarget] = useState(String(task.target))
  const lk = task.link
  const name = task.product?.name || task.product_name || ''
  const listing = lk?.item_title || task.title || lk?.seller || ''
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['tasks'] })
    qc.invalidateQueries({ queryKey: ['research'] })
  }
  const save = useMutation({
    mutationFn: () => api.patch<LinkTask>(`/api/tasks/${task.id}`, { target: Number(target) }),
    onSuccess: () => {
      toast.success(r.saved)
      refresh()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const del = useMutation({
    mutationFn: () => api.del(`/api/tasks/${task.id}`),
    onSuccess: () => {
      toast.success(r.deleted)
      refresh()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const n = Number(target)
  const changed = target !== String(task.target) && Number.isInteger(n) && n >= 1 && n <= 999
  return (
    <div className={cn('flex flex-wrap items-center gap-3 rounded-xl border bg-card p-2.5', task.done && 'opacity-75')}>
      <Thumb src={lk?.image} className="size-14 shrink-0 rounded-lg" />
      <div className="grid min-w-0 flex-1 basis-56 gap-1">
        {task.product ? (
          <Link to={`/products/${task.product.id}`} className="truncate text-sm font-medium hover:underline">{name || listing}</Link>
        ) : (
          <p className="truncate text-sm font-medium">{name || listing}</p>
        )}
        <p className="truncate text-xs text-muted-foreground">
          {[listing !== name ? listing : '', task.account_name || r.allAccounts, r.madeOn(fmtDate(task.created, { day: 'numeric', month: 'short' }))].filter(Boolean).join(' · ')}
          {!lk && <span className="text-warn"> · {r.linkRemoved}</span>}
          {lk && !lk.active && <span className="text-warn"> · {r.linkOff}</span>}
        </p>
        {task.note && <p className="text-xs">{task.note}</p>}
        <div className="flex items-center gap-2">
          <Progress value={Math.min(100, (task.progress / task.target) * 100)} className="h-1.5 max-w-48" />
          <span className="shrink-0 text-xs tabular-nums whitespace-nowrap text-muted-foreground">{t.tasks.progress(task.progress, task.target)}</span>
          {task.done && task.closed_at && (
            <span className="inline-flex items-center gap-1 text-xs text-ok">
              <CheckCircle2 className="size-3.5" /> {r.doneOn(fmtDate(task.closed_at, { day: 'numeric', month: 'short' }))}
            </span>
          )}
        </div>
      </div>
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          if (changed) save.mutate()
        }}
      >
        <Input inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/\D/g, ''))} aria-label={r.editTarget} className="h-11 w-16 tabular-nums md:h-9" />
        {changed && (
          <Button type="submit" size="sm" className="max-md:h-11" disabled={save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" />} {r.saveTarget}
          </Button>
        )}
        {lk && (
          <Button variant="ghost" size="icon" className="max-md:size-11" asChild>
            <a href={lk.url} target="_blank" rel="noreferrer" title={r.openShop} aria-label={r.openShop}><ExternalLink /></a>
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="hover:text-bad max-md:size-11"
          title={r.deleteTask}
          aria-label={r.deleteTask}
          disabled={del.isPending}
          onClick={() => confirm(r.deleteAsk(name || listing)) && del.mutate()}
        >
          <Trash2 />
        </Button>
      </form>
    </div>
  )
}
