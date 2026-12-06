import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Logo } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LanguageSwitch } from '@/components/LanguageSwitch'
import { api, type Me } from '@/lib/api'
import { setLang, useLang, useT, type Lang } from '@/lib/i18n'
import { canOpen, homeFor } from '@/lib/roles'

export default function Login() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const next = useSearchParams()[0].get('next') || ''
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const t = useT().shell.login
  const lang = useLang()
  const [picked, setPicked] = useState(false) // chosen here: saved on the account after logging in
  const pick = (l: Lang) => {
    setLang(l)
    setPicked(true)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      let me = await api.post<Me>('/api/login', { username: username.trim(), password })
      if (picked && me.language !== lang) me = await api.put<Me>('/api/me/language', { language: lang }).catch(() => me)
      qc.clear()
      qc.setQueryData(['me'], me)
      // only same-site paths; a page the role can't open falls back to its home
      const ok = next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login') && canOpen(me.role, next)
      nav(ok ? next : homeFor(me.role), { replace: true })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <form onSubmit={submit} className="grid w-full max-w-sm gap-4 rounded-xl border bg-card p-6">
        <div className="flex items-center gap-2">
          <Logo />
          <span className="font-semibold tracking-tight">AutoEdit</span>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="username">{t.username}</Label>
          <Input id="username" autoComplete="username" autoCapitalize="none" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="password">{t.password}</Label>
          <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <Button type="submit" disabled={busy || !username.trim() || !password}>
          {busy && <Loader2 className="animate-spin" />} {t.logIn}
        </Button>
        {error && <p role="alert" className="text-sm text-bad">{error}</p>}
        <LanguageSwitch value={lang} onChange={pick} label={t.language} className="max-w-none" />
      </form>
    </div>
  )
}
