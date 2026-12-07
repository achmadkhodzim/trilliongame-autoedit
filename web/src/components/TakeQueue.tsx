// The Dashboard's to-edit queue: takes in input/ (and the account folders) with no edit yet.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Inbox, Scissors } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Thumb } from '@/components/common'
import { SelectAll } from '@/components/SelectAll'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { api, timeAgo, type InputVideo } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { groupTakes } from '@/lib/takes'
import { cn } from '@/lib/utils'

const SHOWN = 10 // rows before "+ N more"

const inputThumb = (name: string) => `/api/files/thumb?path=${encodeURIComponent(`input/${name}`)}`

/** `takes`: the queue, newest arrival first. `fresh`: names new since the Dashboard was last seen.
 *  `canEdit`: may start edits and skip takes (owner, uploader); others only see the list. */
export function TakeQueue({ takes, fresh, canEdit }: { takes: InputVideo[]; fresh: ReadonlySet<string>; canEdit: boolean }) {
  const t = useT()
  const d = t.dashboard
  const nav = useNavigate()
  const qc = useQueryClient()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [all, setAll] = useState(false)

  const names = takes.map((v) => v.name)
  const sel = names.filter((x) => picked.has(x)) // a take that left the queue drops out
  const pick = (list: string[], on: boolean) =>
    setPicked((cur) => {
      const next = new Set(cur)
      for (const x of list) if (on) next.add(x)
      else next.delete(x)
      return next
    })
  const edit = (list: string[]) => nav('/new', { state: { videos: list } })

  const skip = useMutation({
    mutationFn: ({ list, on }: { list: string[]; on: boolean }) => api.post('/api/inputs/skip', { names: list, skip: on }),
    onSuccess: (_, { list, on }) => {
      qc.invalidateQueries({ queryKey: ['inputs'] })
      pick(list, false)
      if (on)
        toast(d.skippedToast(list.length), { action: { label: d.undo, onClick: () => skip.mutate({ list, on: false }) } })
    },
    onError: (e) => toast.error((e as Error).message),
  })

  // the first SHOWN rows in group order, so the cut never leaves a group header without rows
  const groups = groupTakes(takes, t.takes.noAccount)
  let budget = all ? Infinity : SHOWN
  const visible = groups
    .map((g) => {
      const rows = g.takes.slice(0, Math.max(0, budget))
      budget -= rows.length
      return { ...g, rows }
    })
    .filter((g) => g.rows.length)
  const hidden = takes.length - visible.reduce((a, g) => a + g.rows.length, 0)
  const freshN = takes.filter((v) => fresh.has(v.name)).length

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <Inbox className="size-4 text-primary" />
        <h2 className="text-base font-semibold">{d.queueTitle}</h2>
        <span className="text-sm text-muted-foreground">{d.queueWaiting(takes.length)}</span>
        {freshN > 0 && (
          <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">{d.newCount(freshN)}</span>
        )}
        {canEdit && (
          <div className="ml-auto flex flex-wrap gap-2">
            {sel.length > 0 && (
              <Button size="sm" variant="outline" disabled={skip.isPending} onClick={() => skip.mutate({ list: sel, on: true })} title={d.skipHint}>
                {d.skipSelected(sel.length)}
              </Button>
            )}
            <Button size="sm" onClick={() => edit(sel.length ? sel : names)}>
              <Scissors /> {sel.length ? d.editSelected(sel.length) : d.editAllN(takes.length)}
            </Button>
          </div>
        )}
      </div>

      {canEdit && (
        <div className="flex items-center gap-2 border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          <SelectAll names={names} picked={picked} onChange={pick} label={d.selectAll(takes.length)} />
          <span className="ml-auto">{d.queueOrder}</span>
        </div>
      )}

      {visible.map((g) => (
        <section key={g.account_id ?? 'none'}>
          <div className="flex items-center gap-2 border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
            {canEdit ? (
              <SelectAll
                names={g.takes.map((v) => v.name)}
                picked={picked}
                onChange={pick}
                aria={d.selectAccount(g.account_name)}
                label={<><span className="font-medium text-foreground">{g.account_name}</span> ({g.takes.length})</>}
              />
            ) : (
              <span><span className="font-medium text-foreground">{g.account_name}</span> ({g.takes.length})</span>
            )}
            {canEdit && (
              <button className="ml-auto text-primary hover:underline" onClick={() => edit(g.takes.map((v) => v.name))}>
                {d.editAccount}
              </button>
            )}
          </div>
          <ul>
            {g.rows.map((v) => {
              const on = picked.has(v.name)
              const row = (
                <>
                  {canEdit && (
                    <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={on} onChange={() => pick([v.name], !on)} aria-label={v.name} />
                  )}
                  <Thumb src={inputThumb(v.name)} className="aspect-[9/16] w-8 shrink-0 rounded" />
                  <span className="grid min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate">{v.name.split('/').pop()}</span>
                      {fresh.has(v.name) && (
                        <span className="shrink-0 rounded bg-primary px-1 text-[10px] font-bold text-primary-foreground">{d.newBadge}</span>
                      )}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {d.arrived(timeAgo(v.arrived))} · {v.size_mb} MB
                    </span>
                  </span>
                </>
              )
              return (
                <li key={v.name} className={cn('flex items-center gap-3 border-t px-4 py-2 text-sm', on && 'bg-primary/8')}>
                  {canEdit ? (
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">{row}</label>
                  ) : (
                    <div className="flex min-w-0 flex-1 items-center gap-3">{row}</div>
                  )}
                  {canEdit && (
                    <Button size="sm" variant="ghost" className="shrink-0 text-muted-foreground" disabled={skip.isPending} title={d.skipHint} onClick={() => skip.mutate({ list: [v.name], on: true })}>
                      {d.skip}
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      {(hidden > 0 || all) && takes.length > SHOWN && (
        <button className="w-full border-t px-4 py-2 text-left text-xs text-primary hover:bg-accent/50" onClick={() => setAll(!all)}>
          {all ? d.showLess : d.moreTakes(hidden)}
        </button>
      )}
    </Card>
  )
}
