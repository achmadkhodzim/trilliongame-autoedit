import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, CheckCircle2, Cpu, FolderOpen, Loader2, Smartphone, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Field, Page, PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { api, type Settings as S } from '@/lib/api'
import { disableSystem, enableSystem, systemSupported, useSystemEnabled } from '@/lib/taskAlerts'

const WHISPER = ['large-v3', 'large-v3-turbo', 'medium', 'small']

export default function Settings() {
  const qc = useQueryClient()
  const { data: s } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<S>('/api/settings') })
  const [m, setM] = useState({ llm: '', whisper: '', detector: '', similarity: '' })
  const [lim, setLim] = useState({ shopee: '', tiktok: '' })
  const [tg, setTg] = useState({ enabled: false, token: '', chat_id: '' })

  useEffect(() => {
    if (!s) return
    setM(s.models)
    setLim({ shopee: s.link_limits?.shopee == null ? '' : String(s.link_limits.shopee), tiktok: s.link_limits?.tiktok == null ? '' : String(s.link_limits.tiktok) })
    setTg({ enabled: s.telegram.enabled, token: '', chat_id: s.telegram.chat_id })
  }, [s])

  const save = useMutation({
    mutationFn: () =>
      api.put<S>('/api/settings', {
        engine_overrides: {
          ...s!.engine_overrides,
          llm: { ...(s!.engine_overrides.llm || {}), model: m.llm },
          transcribe: { ...(s!.engine_overrides.transcribe || {}), model: m.whisper },
          detect: { ...(s!.engine_overrides.detect || {}), model: m.detector, similarity_model: m.similarity },
        },
        telegram: tg,
      }),
    onSuccess: (d) => {
      qc.setQueryData(['settings'], d)
      qc.invalidateQueries({ queryKey: ['tpl-base'] })
      toast.success('Settings saved')
    },
    onError: (e) => toast.error((e as Error).message),
  })

  const saveLimits = useMutation({
    mutationFn: (link_limits: S['link_limits']) => api.put<S>('/api/settings', { link_limits }),
    onSuccess: (d) => {
      qc.setQueryData(['settings'], d)
      toast.success('Seller link limits saved')
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const submitLimits = () => {
    const out: Record<string, number | null> = {}
    for (const [k, label] of [['shopee', 'Shopee'], ['tiktok', 'TikTok']] as const) {
      const t = lim[k].trim()
      if (t === '') out[k] = null // empty = no limit
      else if (!/^d+$/.test(t) || Number(t) < 1) return toast.error(`${label}: enter a whole number of 1 or more, or leave it empty for no limit`)
      else out[k] = Number(t)
    }
    saveLimits.mutate(out as S['link_limits'])
  }

  if (!s) return <PageHeader title="Settings" sub="Loading…" />
  const port = location.port || '80'

  return (
    <>
      <PageHeader title="Settings">
        <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending && <Loader2 className="animate-spin" />} Save
        </Button>
      </PageHeader>
      <Page className="grid grid-cols-[minmax(0,1fr)] gap-4 @3xl/main:grid-cols-2 @3xl/main:items-start">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Cpu className="size-4" /> This PC</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            <Status ok={!!s.gpu} label={s.gpu ? `GPU: ${s.gpu}` : 'GPU not found (nvidia-smi)'} />
            <Status ok={s.ollama.ok} label={s.ollama.ok ? `Ollama running (${s.ollama.models.length} models)` : `Ollama not reachable at ${s.ollama.url}. Run “ollama serve”.`} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Smartphone className="size-4" /> Open on your phone</CardTitle>
            <CardDescription>Phone and PC on the same Wi-Fi.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {s.lan_ips.map((ip) => (
              <code key={ip} className="rounded bg-muted px-2 py-1">http://{ip}:{port}</code>
            ))}
            <p className="text-xs text-muted-foreground">
              iPhone: Safari → Share → Add to Home Screen. Android: Chrome menu → Add to Home screen.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><FolderOpen className="size-4" /> Folders</CardTitle>
            <CardDescription>Set MEDIA_ROOT in the .env file at the repo root, then restart the server.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {Object.entries(s.paths).map(([k, v]) => (
              <div key={k} className="grid gap-0.5">
                <span className="text-xs capitalize text-muted-foreground">{k.replace('_', ' ')}</span>
                <code className="break-all text-xs">{v}</code>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">AI models</CardTitle>
            <CardDescription>All run locally. Changes apply to new edits.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <Field label="Language model (Ollama)">
              <Select value={m.llm} onValueChange={(v) => setM({ ...m, llm: v })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[...new Set([m.llm, ...s.ollama.models])].filter(Boolean).map((x) => (
                    <SelectItem key={x} value={x}>{x}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Speech-to-text (Whisper)">
              <Select value={m.whisper} onValueChange={(v) => setM({ ...m, whisper: v })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[...new Set([m.whisper, ...WHISPER])].filter(Boolean).map((x) => (
                    <SelectItem key={x} value={x}>{x}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Product detector">
              <Input value={m.detector} onChange={(e) => setM({ ...m, detector: e.target.value })} />
            </Field>
            <Field label="Photo matcher">
              <Input value={m.similarity} onChange={(e) => setM({ ...m, similarity: e.target.value })} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Seller links per video</CardTitle>
            <CardDescription>The most seller links one video can carry in its upload report. Leave a field empty for no limit.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <Field label="Shopee">
              <Input inputMode="numeric" placeholder="No limit" value={lim.shopee} onChange={(e) => setLim({ ...lim, shopee: e.target.value })} />
            </Field>
            <Field label="TikTok">
              <Input inputMode="numeric" placeholder="No limit" value={lim.tiktok} onChange={(e) => setLim({ ...lim, tiktok: e.target.value })} />
            </Field>
            <Button size="sm" className="justify-self-start" disabled={saveLimits.isPending} onClick={submitLimits}>
              {saveLimits.isPending && <Loader2 className="animate-spin" />} Save limits
            </Button>
          </CardContent>
        </Card>

        <NotifyCard />

        <Card className="@3xl/main:col-span-2">
          <CardHeader className="flex-row items-start justify-between gap-3">
            <div>
              <CardTitle className="text-base">Telegram bot</CardTitle>
              <CardDescription>Coming soon: send a video to the bot and get the edit back. Settings are saved now.</CardDescription>
            </div>
            <Switch checked={tg.enabled} onCheckedChange={(v) => setTg({ ...tg, enabled: v })} />
          </CardHeader>
          <CardContent className="grid gap-3 @2xl/main:grid-cols-2">
            <Field label="Bot token" hint={s.telegram.has_token ? 'saved' : undefined}>
              <Input type="password" placeholder={s.telegram.has_token ? '•••••••• (leave empty to keep)' : 'from @BotFather'} value={tg.token} onChange={(e) => setTg({ ...tg, token: e.target.value })} />
            </Field>
            <Field label="Your chat ID">
              <Input value={tg.chat_id} onChange={(e) => setTg({ ...tg, chat_id: e.target.value })} />
            </Field>
          </CardContent>
        </Card>
      </Page>
    </>
  )
}

function NotifyCard() {
  const on = useSystemEnabled()
  const ok = systemSupported()
  const blocked = ok && Notification.permission === 'denied'
  const toggle = async (v: boolean) => {
    if (!v) return disableSystem()
    if (!(await enableSystem())) toast.error('The browser blocked notifications. Allow them in the site settings (lock icon in the address bar).')
  }
  return (
    <Card className="@3xl/main:col-span-2">
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base"><Bell className="size-4" /> Notifications</CardTitle>
          <CardDescription>
            A pop-up shows in the app whenever a task finishes: an edit done, failed or waiting for its product, a redo note read, a product added, a cover title ready.
            {' '}Switch on to also get a system notification while this tab is in the background.
          </CardDescription>
        </div>
        <Switch checked={on} disabled={!ok || blocked} onCheckedChange={(v) => void toggle(v)} />
      </CardHeader>
      <CardContent className="grid gap-3 text-sm text-muted-foreground">
        {(!ok || blocked) && (
          <p>
            {!ok
              ? 'System notifications only work when the dashboard is opened on this PC at http://localhost:8000 (browsers block them on LAN addresses). In-app pop-ups work everywhere.'
              : 'Blocked by the browser: allow notifications for this site (lock icon in the address bar), then switch on.'}
          </p>
        )}
        <div>
          <Button variant="outline" size="sm" onClick={() => void api.post('/api/events/test', {})}>Send a test</Button>
          <span className="ml-2 text-xs">Shows up within a few seconds (switch to another tab first to test the system one).</span>
        </div>
      </CardContent>
    </Card>
  )
}

function Status({ ok, label }: { ok: boolean; label: string }) {
  return (
    <p className="flex items-start gap-2">
      {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-bad" />}
      {label}
    </p>
  )
}
