import { Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { upload } from '@/lib/api'
import { targetValue, type CommissionSource, type UploadResult, type UploadTarget } from '@/lib/commission'
import { fmtDate, fmtNumber, useLang, useT } from '@/lib/i18n'
import { useAccounts } from '@/lib/accounts'
import { cn } from '@/lib/utils'

type Choice = 'account' | 'other' | 'peek'
const NEW = '__new__'

function sizeText(bytes: number, lang: 'en' | 'id'): string {
  const mb = bytes / 1048576
  return mb >= 1 ? `${fmtNumber(mb, { maximumFractionDigits: 1 }, lang)} MB` : `${fmtNumber(Math.max(1, Math.round(bytes / 1024)), undefined, lang)} KB`
}

/** One radio card of "Save where?". */
function Option({ on, onPick, title, tag, hint, children }: { on: boolean; onPick: () => void; title: string; tag?: string; hint: string; children?: React.ReactNode }) {
  return (
    <div
      role="radio"
      aria-checked={on}
      tabIndex={0}
      onClick={onPick}
      onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && e.target === e.currentTarget && (e.preventDefault(), onPick())}
      className={cn('grid cursor-pointer grid-cols-[1.25rem_minmax(0,1fr)] gap-3 rounded-xl border p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring', on && 'border-primary bg-primary/8')}
    >
      <span className={cn('mt-0.5 size-4 rounded-full border-2 border-muted-foreground', on && 'border-primary bg-primary shadow-[inset_0_0_0_3px_var(--card)]')} />
      <div className="grid min-w-0 gap-1">
        <p className="text-sm font-medium">
          {title}
          {tag && <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">{tag}</span>}
        </p>
        <p className="text-xs text-muted-foreground">{hint}</p>
        {on && children && (
          <div className="mt-1 grid gap-2" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            {children}
          </div>
        )}
      </div>
    </div>
  )
}

/** Picks where a Shopee commission CSV goes (an app account, another source, or just a look) and posts it. */
export function UploadDialog({ open, onOpenChange, file, onFile, sources, defaultAccount, onDone }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  file: File | null
  onFile: (f: File | null) => void
  sources: CommissionSource[]
  defaultAccount: string // sidebar account id, or ''
  onDone: (r: UploadResult, fileName: string) => void
}) {
  const t = useT().commission
  const u = t.upload
  const lang = useLang()
  const accounts = (useAccounts().data ?? []).filter((a) => a.active)
  const others = sources.filter((s) => !s.account_id)
  const [choice, setChoice] = useState<Choice>('account')
  const [account, setAccount] = useState('')
  const [source, setSource] = useState('')
  const [newName, setNewName] = useState('')
  const [lines, setLines] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  // every time the dialog opens: the sidebar account (or the only one) is the default
  useEffect(() => {
    if (!open) return
    setChoice(accounts.length || !others.length ? 'account' : 'other')
    setBusy(false)
  }, [open])
  const accountId = account && accounts.some((a) => a.id === account) ? account : accounts.some((a) => a.id === defaultAccount) ? defaultAccount : accounts.length === 1 ? accounts[0].id : ''
  const sourceId = source === NEW || (source && others.some((s) => s.id === source)) ? source : others.length ? others[0].id : NEW

  // the line count of the picked file (the report has one header row)
  useEffect(() => {
    setLines(null)
    if (!file) return
    let stale = false
    file.text().then((s) => {
      if (stale) return
      const n = s.split(/\r?\n/).filter((l) => l.trim()).length
      setLines(Math.max(0, n - 1))
    }, () => undefined)
    return () => {
      stale = true
    }
  }, [file])

  const target: UploadTarget | null =
    choice === 'peek' ? { kind: 'peek' }
    : choice === 'account' ? (accountId ? { kind: 'account', id: accountId } : null)
    : sourceId === NEW ? (newName.trim() ? { kind: 'new', name: newName.trim() } : null)
    : { kind: 'source', id: sourceId }
  const isCsv = !file || /\.csv$/i.test(file.name)
  const ready = !!file && isCsv && !!target && !busy

  const send = async () => {
    if (!file || !target) return
    setBusy(true)
    try {
      const r = (await upload('/api/commission/upload', [file], 'file', undefined, { target: targetValue(target) })) as unknown as UploadResult
      toast.success(target.kind === 'peek' ? u.resultPeek : u.resultSaved(r.new, r.updated, r.same))
      onDone(r, file.name)
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t.states.uploadError)
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{u.title}</DialogTitle>
          <DialogDescription className="sr-only">{t.dropHint}</DialogDescription>
        </DialogHeader>

        <button
          type="button"
          onClick={() => input.current?.click()}
          className="rounded-xl border-[1.5px] border-dashed p-4 text-center text-sm text-muted-foreground outline-none hover:border-foreground/50 focus-visible:ring-2 focus-visible:ring-ring"
        >
          {file ? (
            <>
              <b className="break-all text-foreground">{file.name}</b>
              <br />
              {u.fileInfo(lines == null ? '…' : fmtNumber(lines, undefined, lang), fmtDate(file.lastModified / 1000, { day: 'numeric', month: 'short', year: 'numeric' }, lang), sizeText(file.size, lang))}
            </>
          ) : (
            u.chooseFile
          )}
        </button>
        <input ref={input} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
        {!isCsv && <p className="text-sm text-bad">{u.notCsv}</p>}

        <div className="grid gap-2" role="radiogroup" aria-label={u.where}>
          <p className="text-xs text-muted-foreground">{u.where}</p>
          <Option on={choice === 'account'} onPick={() => setChoice('account')} title={u.account} tag={t.accountKind} hint={u.accountHint}>
            <Select value={accountId} onValueChange={setAccount}>
              <SelectTrigger className="w-full" aria-label={u.account}>
                <SelectValue placeholder={u.noTarget} />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Option>
          <Option on={choice === 'other'} onPick={() => setChoice('other')} title={u.other} hint={u.otherHint}>
            <Select value={sourceId} onValueChange={setSource}>
              <SelectTrigger className="w-full" aria-label={u.other}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {others.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
                <SelectItem value={NEW}>{u.newSource}</SelectItem>
              </SelectContent>
            </Select>
            {sourceId === NEW && <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={u.newName} aria-label={u.newName} maxLength={60} />}
          </Option>
          <Option on={choice === 'peek'} onPick={() => setChoice('peek')} title={u.peek} hint={u.peekHint} />
        </div>

        <DialogFooter className="items-center sm:justify-between">
          <p className="text-xs text-muted-foreground sm:max-w-[60%]">{u.safeAgain}</p>
          <Button onClick={send} disabled={!ready}>
            {busy && <Loader2 className="animate-spin" />}
            {busy ? u.saving : t.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
