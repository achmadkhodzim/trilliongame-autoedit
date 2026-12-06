import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Page, PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useAccounts } from '@/lib/accounts'
import { api, type Account } from '@/lib/api'
import { useT } from '@/lib/i18n'

const COLS = 'md:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_60px]'
type Editable = 'name' | 'studio' | 'shopee_username' | 'tiktok_username'

export default function Accounts() {
  const t = useT()
  const qc = useQueryClient()
  const { data: accounts = [], isLoading } = useAccounts()
  const done = () => qc.invalidateQueries({ queryKey: ['accounts'] })
  const patch = useMutation({
    mutationFn: (v: { id: string; body: Record<string, unknown> }) => api.patch<Account>(`/api/accounts/${v.id}`, v.body),
    onSuccess: done,
    onError: (e) => {
      toast.error((e as Error).message)
      done() // put the controls back to what the server has
    },
  })

  return (
    <>
      <PageHeader title={t.accounts.title} sub={t.accounts.sub} />
      <Page className="grid max-w-5xl gap-4">
        <Card>
          <CardContent className="grid gap-3 pt-6">
            {isLoading && <p className="text-sm text-muted-foreground">{t.common.loading}</p>}
            {!isLoading && accounts.length === 0 && <p className="text-sm text-muted-foreground">{t.accounts.empty}</p>}
            <div className={`hidden gap-3 text-xs text-muted-foreground md:grid ${COLS}`}>
              <span>{t.accounts.name}</span>
              <span>{t.accounts.folder}</span>
              <span>{t.accounts.studio}</span>
              <span>{t.accounts.shopeeUsername}</span>
              <span>{t.accounts.tiktokUsername}</span>
              <span>{t.accounts.active}</span>
            </div>
            <ul className="divide-y">
              {accounts.map((a) => (
                <li key={a.id} className={`grid grid-cols-2 items-center gap-3 py-2 ${COLS}`}>
                  <Cell account={a} field="name" label={t.accounts.name} onSave={(body) => patch.mutate({ id: a.id, body })} />
                  <code className="truncate text-xs text-muted-foreground" title={`input/${a.folder}`}>{a.folder}</code>
                  <Cell account={a} field="studio" label={t.accounts.studio} onSave={(body) => patch.mutate({ id: a.id, body })} />
                  <Cell account={a} field="shopee_username" label={t.accounts.shopeeUsername} onSave={(body) => patch.mutate({ id: a.id, body })} />
                  <Cell account={a} field="tiktok_username" label={t.accounts.tiktokUsername} onSave={(body) => patch.mutate({ id: a.id, body })} />
                  <Switch checked={a.active} aria-label={t.accounts.isActive(a.name)} onCheckedChange={(active) => patch.mutate({ id: a.id, body: { active } })} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <AddAccount onAdded={done} />
      </Page>
    </>
  )
}

/** A text box that saves on blur when the value changed. */
function Cell({ account, field, label, onSave }: { account: Account; field: Editable; label: string; onSave: (body: Record<string, unknown>) => void }) {
  const t = useT()
  const [v, setV] = useState(account[field])
  const [seen, setSeen] = useState(account[field])
  if (seen !== account[field]) {
    setSeen(account[field]) // follow the server
    setV(account[field])
  }
  const save = () => {
    const val = v.trim()
    if (val === account[field]) return setV(val)
    if (field === 'name' && !val) {
      toast.error(t.accounts.nameRequired)
      return setV(account[field])
    }
    onSave({ [field]: val })
  }
  return <Input value={v} aria-label={t.accounts.fieldOf(label, account.name)} placeholder={label} autoComplete="off" onChange={(e) => setV(e.target.value)} onBlur={save} />
}

function AddAccount({ onAdded }: { onAdded: () => void }) {
  const t = useT()
  const empty = { name: '', folder: '', studio: '', shopee_username: '', tiktok_username: '' }
  const [f, setF] = useState(empty)
  const add = useMutation({
    mutationFn: () => api.post<Account>('/api/accounts', { ...f, name: f.name.trim(), folder: f.folder.trim() }),
    onSuccess: (a) => {
      toast.success(t.accounts.added(a.name))
      setF(empty)
      onAdded()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    add.mutate()
  }
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Plus className="size-4" /> {t.accounts.add}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <Input placeholder={t.accounts.name} aria-label={t.accounts.name} autoComplete="off" value={f.name} onChange={set('name')} />
          <div className="grid gap-1">
            <Input placeholder={t.accounts.folder} aria-label={t.accounts.folder} autoCapitalize="none" autoComplete="off" value={f.folder} onChange={set('folder')} />
            <p className="text-xs text-muted-foreground">{t.accounts.folderHint}</p>
          </div>
          <Input placeholder={t.accounts.studio} aria-label={t.accounts.studio} autoComplete="off" value={f.studio} onChange={set('studio')} />
          <span className="hidden sm:block" />
          <Input placeholder={t.accounts.shopeeUsername} aria-label={t.accounts.shopeeUsername} autoCapitalize="none" autoComplete="off" value={f.shopee_username} onChange={set('shopee_username')} />
          <Input placeholder={t.accounts.tiktokUsername} aria-label={t.accounts.tiktokUsername} autoCapitalize="none" autoComplete="off" value={f.tiktok_username} onChange={set('tiktok_username')} />
          <Button type="submit" className="sm:col-span-2" disabled={add.isPending || !f.name.trim() || !f.folder.trim()}>
            {t.accounts.add}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
