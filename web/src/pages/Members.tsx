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
import { api, type Member, type Role } from '@/lib/api'
import { useMe } from '@/lib/me'

const ROLES: { value: Role; label: string }[] = [
  { value: 'owner', label: 'Owner' },
  { value: 'admin', label: 'Admin' },
  { value: 'uploader', label: 'Uploader' },
  { value: 'talent', label: 'Talent' },
]

export default function Members() {
  const qc = useQueryClient()
  const meId = useMe().data?.id
  const { data: members = [], isLoading } = useQuery({ queryKey: ['members'], queryFn: () => api.get<Member[]>('/api/users') })
  const done = () => qc.invalidateQueries({ queryKey: ['members'] })
  const patch = useMutation({
    mutationFn: (v: { id: number; body: Record<string, unknown> }) => api.patch<Member>(`/api/users/${v.id}`, v.body),
    onSuccess: (_m, v) => {
      done()
      if (String(v.id) === String(meId)) qc.invalidateQueries({ queryKey: ['me'] }) // the nav follows my own change
    },
    onError: (e) => {
      toast.error((e as Error).message)
      done() // put the controls back to what the server has
    },
  })
  const reset = (m: Member) => {
    const pw = window.prompt(`New password for ${m.username} (at least 8 characters)`)
    if (!pw) return
    patch.mutate({ id: m.id, body: { password: pw } }, { onSuccess: () => toast.success(`Password changed for ${m.username}`) })
  }

  return (
    <>
      <PageHeader title="Members" sub="Who can log in, and what they can do" />
      <Page className="grid max-w-3xl gap-4">
        <Card>
          <CardContent className="grid gap-3 pt-6">
            {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
            <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_120px_60px_130px] gap-3 text-xs text-muted-foreground md:grid">
              <span>Username</span>
              <span>Name</span>
              <span>Role</span>
              <span>Active</span>
              <span />
            </div>
            <ul className="divide-y">
              {members.map((m) => (
                <li key={m.id} className="grid grid-cols-2 items-center gap-3 py-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_120px_60px_130px]">
                  <span className="truncate text-sm font-medium">
                    {m.username}
                    {m.id === meId && <span className="ml-1.5 text-xs font-normal text-muted-foreground">you</span>}
                  </span>
                  <span className="truncate text-sm text-muted-foreground">{m.display_name || '–'}</span>
                  <Select value={m.role} onValueChange={(role) => patch.mutate({ id: m.id, body: { role } })}>
                    <SelectTrigger className="w-full" aria-label={`Role of ${m.username}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ROLES.map((r) => (
                        <SelectItem key={r.value} value={r.value}>
                          {r.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Switch checked={m.active} aria-label={`${m.username} is active`} onCheckedChange={(active) => patch.mutate({ id: m.id, body: { active } })} />
                  <Button size="sm" variant="outline" onClick={() => reset(m)}>
                    Reset password
                  </Button>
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

function AddMember({ onAdded }: { onAdded: () => void }) {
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
      toast.success(`Added ${m.username}`)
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
          <UserPlus className="size-4" /> Add member
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <Input placeholder="Username" aria-label="Username" autoCapitalize="none" autoComplete="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
          <Input placeholder="Name" aria-label="Name" autoComplete="off" value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} />
          <Select value={f.role} onValueChange={(role) => setF({ ...f, role: role as Role })}>
            <SelectTrigger className="w-full" aria-label="Role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROLES.map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input type="password" placeholder="Password (at least 8 characters)" aria-label="Password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <Button type="submit" className="sm:col-span-2" disabled={add.isPending || !f.username.trim() || f.password.length < 8}>
            Add member
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
