import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UserPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { ExtensionKey } from '@/components/ExtensionKey'
import { Page, PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { api, type Account, type Member, type Role } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useAccounts } from '@/lib/accounts'
import { useMe } from '@/lib/me'

const ROLES: Role[] = ['owner', 'admin', 'uploader', 'talent']

export default function Members() {
  const t = useT()
  const qc = useQueryClient()
  const meId = useMe().data?.id
  const { data: members = [], isLoading } = useQuery({ queryKey: ['members'], queryFn: () => api.get<Member[]>('/api/users') })
  const { data: accounts = [] } = useAccounts()
  const done = () => qc.invalidateQueries({ queryKey: ['members'] })
  const patch = useMutation({
    mutationFn: (v: { id: number; body: Record<string, unknown> }) => api.patch<Member>(`/api/users/${v.id}`, v.body),
    onSuccess: (m, v) => {
      qc.setQueryData<Member[]>(['members'], (old) => old?.map((x) => (x.id === m.id ? { ...x, ...m } : x)))
      done()
      if (String(v.id) === String(meId)) qc.invalidateQueries({ queryKey: ['me'] }) // the nav follows my own change
    },
    onError: (e) => {
      toast.error((e as Error).message)
      done() // put the controls back to what the server has
    },
  })
  const reset = (m: Member) => {
    const pw = window.prompt(t.members.newPasswordAsk(m.username))
    if (!pw) return
    patch.mutate({ id: m.id, body: { password: pw } }, { onSuccess: () => toast.success(t.members.passwordChanged(m.username)) })
  }

  return (
    <>
      <PageHeader title={t.members.title} sub={t.members.sub} />
      <Page className="grid max-w-3xl gap-4">
        <Card>
          <CardContent className="grid gap-3 pt-6">
            {isLoading && <p className="text-sm text-muted-foreground">{t.common.loading}</p>}
            <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_120px_60px_130px] gap-3 text-xs text-muted-foreground md:grid">
              <span>{t.members.username}</span>
              <span>{t.members.name}</span>
              <span>{t.members.role}</span>
              <span>{t.members.active}</span>
              <span />
            </div>
            <ul className="divide-y">
              {members.map((m) => (
                <li key={m.id} className="grid grid-cols-2 items-center gap-3 py-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_120px_60px_130px]">
                  <span className="truncate text-sm font-medium">
                    {m.username}
                    {m.id === meId && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{t.members.you}</span>}
                  </span>
                  <span className="truncate text-sm text-muted-foreground">{m.display_name || '–'}</span>
                  <Select value={m.role} onValueChange={(role) => patch.mutate({ id: m.id, body: { role } })}>
                    <SelectTrigger className="w-full" aria-label={t.members.roleOf(m.username)}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ROLES.map((r) => (
                        <SelectItem key={r} value={r}>
                          {t.common.role[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Switch checked={m.active} aria-label={t.members.isActive(m.username)} onCheckedChange={(active) => patch.mutate({ id: m.id, body: { active } })} />
                  <Button size="sm" variant="outline" onClick={() => reset(m)}>
                    {t.members.resetPassword}
                  </Button>
                  <div className="col-span-2 md:col-span-full">
                    <AccountTicks member={m} accounts={accounts} busy={patch.isPending && patch.variables?.id === m.id} onSave={(account_ids) => patch.mutate({ id: m.id, body: { account_ids } })} />
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <AddMember onAdded={done} />
        <ExtensionKey />
      </Page>
    </>
  )
}

/** Which accounts a member may see; the owner always sees all. */
function AccountTicks({ member, accounts, busy, onSave }: { member: Member; accounts: Account[]; busy: boolean; onSave: (ids: string[]) => void }) {
  const t = useT().members
  if (member.role === 'owner') return <p className="text-xs text-muted-foreground">{t.accounts}: {t.allAccounts}</p>
  if (!accounts.length) return <p className="text-xs text-muted-foreground">{t.noAccountsExist}</p>
  const held = member.account_ids ?? []
  const toggle = (id: string, on: boolean) => onSave(on ? [...held, id] : held.filter((x) => x !== id))
  return (
    <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <legend className="sr-only">{t.accounts}</legend>
      <span className="text-xs text-muted-foreground" aria-hidden>{t.accounts}</span>
      {accounts.map((a) => (
        <label key={a.id} className="flex min-h-11 items-center gap-2 text-sm md:min-h-8">
          <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={held.includes(a.id)} disabled={busy} onChange={(e) => toggle(a.id, e.target.checked)} />
          {a.name}
        </label>
      ))}
    </fieldset>
  )
}

function AddMember({ onAdded }: { onAdded: () => void }) {
  const t = useT()
  const [f, setF] = useState({ username: '', display_name: '', role: 'talent' as Role, password: '' })
  const add = useMutation({
    mutationFn: () =>
      api.post<Member>('/api/users', {
        username: f.username.trim(),
        password: f.password,
        role: f.role,
        ...(f.display_name.trim() ? { display_name: f.display_name.trim() } : {}),
      }),
    onSuccess: (m) => {
      toast.success(t.members.added(m.username))
      setF({ username: '', display_name: '', role: 'talent', password: '' })
      onAdded()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    add.mutate()
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <UserPlus className="size-4" /> {t.members.add}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <Input placeholder={t.members.username} aria-label={t.members.username} autoCapitalize="none" autoComplete="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
          <Input placeholder={t.members.name} aria-label={t.members.name} autoComplete="off" value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} />
          <Select value={f.role} onValueChange={(role) => setF({ ...f, role: role as Role })}>
            <SelectTrigger className="w-full" aria-label={t.members.role}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROLES.map((r) => (
                <SelectItem key={r} value={r}>
                  {t.common.role[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input type="password" placeholder={t.members.passwordHint} aria-label={t.members.password} autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <Button type="submit" className="sm:col-span-2" disabled={add.isPending || !f.username.trim() || f.password.length < 8}>
            {t.members.add}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
