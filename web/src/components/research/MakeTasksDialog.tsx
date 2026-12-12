import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Field } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { pickerOptions, useActiveAccount } from '@/lib/activeAccount'
import { api, type LinkTask } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'

const ALL = '__all__'
const DEFAULT_TARGET = 3

/** Turns the picked links into video tasks: a target, one account or all, and a note. */
export function MakeTasksDialog({ linkIds, onClose, onDone }: { linkIds: string[]; onClose: () => void; onDone: () => void }) {
  const t = useT()
  const r = t.research
  const qc = useQueryClient()
  const me = useMe().data
  const [active] = useActiveAccount()
  const options = me ? pickerOptions(me) : []
  const [account, setAccount] = useState(options.some((a) => a.id === active) ? active : ALL)
  const [target, setTarget] = useState(String(DEFAULT_TARGET))
  const [note, setNote] = useState('')
  const n = Number(target)
  const ok = Number.isInteger(n) && n >= 1 && n <= 999
  const make = useMutation({
    mutationFn: () => api.post<LinkTask[]>('/api/tasks', { link_ids: linkIds, target: n, account_id: account === ALL ? null : account, note }),
    onSuccess: (rows) => {
      toast.success(r.made(rows.length))
      qc.invalidateQueries({ queryKey: ['tasks'] })
      qc.invalidateQueries({ queryKey: ['research'] })
      onDone()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{r.dialogTitle(linkIds.length)}</DialogTitle>
          <DialogDescription>{r.dialogHint}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ok && !make.isPending) make.mutate()
          }}
        >
          <Field label={r.target}>
            <Input inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/\D/g, ''))} className="h-11 w-28 tabular-nums md:h-10" aria-invalid={!ok} />
          </Field>
          <Field label={r.account}>
            <Select value={account} onValueChange={setAccount}>
              <SelectTrigger className="w-full data-[size=default]:h-11" aria-label={r.account}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{r.allAccounts}</SelectItem>
                {options.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label={r.note}>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} rows={2} placeholder={r.notePlaceholder} />
          </Field>
          <p className="text-xs text-muted-foreground">{r.sameAgain}</p>
          <DialogFooter>
            <Button type="button" variant="ghost" className="max-md:h-11" onClick={onClose}>{t.common.cancel}</Button>
            <Button type="submit" className="max-md:h-11" disabled={!ok || make.isPending}>
              {make.isPending && <Loader2 className="animate-spin" />} {r.make}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
