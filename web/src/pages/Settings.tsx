import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, CheckCircle2, Cpu, FolderOpen, Loader2, Smartphone, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Field, Page, PageHeader } from '@/components/common'
import { Segmented } from '@/components/Segmented'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { api, type Settings as S } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { parseLimit } from '@/lib/limits'
import { disableSystem, enableSystem, systemSupported, useSystemEnabled } from '@/lib/taskAlerts'

const WHISPER = ['large-v3', 'large-v3-turbo', 'medium', 'small']

export default function Settings() {
  const t = useT()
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
      toast.success(t.settings.saved)
    },
    onError: (e) => toast.error((e as Error).message),
  })

  const saveLimits = useMutation({
    mutationFn: (link_limits: S['link_limits']) => api.put<S>('/api/settings', { link_limits }),
    onSuccess: (d) => {
      qc.setQueryData(['settings'], d)
      toast.success(t.settings.limitsSaved)
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const saveParallel = useMutation({
    mutationFn: (parallel_jobs: number) => api.put<S>('/api/settings', { parallel_jobs }),
    onSuccess: (d) => {
      qc.setQueryData(['settings'], d)
      qc.invalidateQueries({ queryKey: ['activity'] })
      toast.success(t.settings.pc.atOnceSaved(d.parallel_jobs))
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const submitLimits = () => {
    const out: Record<string, number | null> = {}
    for (const [k, label] of [['shopee', 'Shopee'], ['tiktok', 'TikTok']] as const) {
      const n = parseLimit(lim[k])
      if (n === 'invalid') return toast.error(t.settings.limitInvalid(label))
      out[k] = n
    }
    saveLimits.mutate(out as S['link_limits'])
  }

  if (!s) return <PageHeader title={t.settings.title} sub={t.common.loading} />
  const port = location.port || '80'

  return (
    <>
      <PageHeader title={t.settings.title}>
        <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending && <Loader2 className="animate-spin" />} {t.common.save}
        </Button>
      </PageHeader>
      <Page className="grid grid-cols-[minmax(0,1fr)] gap-4 @3xl/main:grid-cols-2 @3xl/main:items-start">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Cpu className="size-4" /> {t.settings.pc.title}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            <Status ok={!!s.gpu} label={s.gpu ? t.settings.pc.gpu(s.gpu) : t.settings.pc.noGpu} />
            <Status ok={s.ollama.ok} label={s.ollama.ok ? t.settings.pc.ollamaOk(s.ollama.models.length) : t.settings.pc.ollamaDown(s.ollama.url)} />
            <div className="mt-2 grid gap-1.5">
              <span className="text-sm font-medium">{t.settings.pc.atOnce}</span>
              <Segmented
                label={t.settings.pc.atOnce}
                value={String(saveParallel.isPending ? saveParallel.variables : s.parallel_jobs)}
                options={Array.from({ length: s.max_parallel }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
                onChange={(v) => saveParallel.mutate(Number(v))}
                className="max-w-56"
              />
              <p className="text-xs text-muted-foreground">{t.settings.pc.atOnceHint}</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Smartphone className="size-4" /> {t.settings.phone.title}</CardTitle>
            <CardDescription>{t.settings.phone.sub}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {s.lan_ips.map((ip) => (
              <code key={ip} className="rounded bg-muted px-2 py-1">http://{ip}:{port}</code>
            ))}
            <p className="text-xs text-muted-foreground">
              {t.settings.phone.install}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><FolderOpen className="size-4" /> {t.settings.folders.title}</CardTitle>
            <CardDescription>{t.settings.folders.sub}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {Object.entries(s.paths).map(([k, v]) => (
              <div key={k} className="grid gap-0.5">
                <span className="text-xs capitalize text-muted-foreground">{t.settings.folders.names[k] ?? k.replace('_', ' ')}</span>
                <code className="break-all text-xs">{v}</code>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t.settings.models.title}</CardTitle>
            <CardDescription>{t.settings.models.sub}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <Field label={t.settings.models.llm}>
              <Select value={m.llm} onValueChange={(v) => setM({ ...m, llm: v })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[...new Set([m.llm, ...s.ollama.models])].filter(Boolean).map((x) => (
                    <SelectItem key={x} value={x}>{x}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t.settings.models.whisper}>
              <Select value={m.whisper} onValueChange={(v) => setM({ ...m, whisper: v })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[...new Set([m.whisper, ...WHISPER])].filter(Boolean).map((x) => (
                    <SelectItem key={x} value={x}>{x}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t.settings.models.detector}>
              <Input value={m.detector} onChange={(e) => setM({ ...m, detector: e.target.value })} />
            </Field>
            <Field label={t.settings.models.similarity}>
              <Input value={m.similarity} onChange={(e) => setM({ ...m, similarity: e.target.value })} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t.settings.limits.title}</CardTitle>
            <CardDescription>{t.settings.limits.sub}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <Field label="Shopee">
              <Input inputMode="numeric" placeholder={t.settings.limits.noLimit} value={lim.shopee} onChange={(e) => setLim({ ...lim, shopee: e.target.value })} />
            </Field>
            <Field label="TikTok">
              <Input inputMode="numeric" placeholder={t.settings.limits.noLimit} value={lim.tiktok} onChange={(e) => setLim({ ...lim, tiktok: e.target.value })} />
            </Field>
            <Button size="sm" className="justify-self-start" disabled={saveLimits.isPending} onClick={submitLimits}>
              {saveLimits.isPending && <Loader2 className="animate-spin" />} {t.settings.limits.save}
            </Button>
          </CardContent>
        </Card>

        <NotifyCard />

        <Card className="@3xl/main:col-span-2">
          <CardHeader className="flex-row items-start justify-between gap-3">
            <div>
              <CardTitle className="text-base">{t.settings.telegram.title}</CardTitle>
              <CardDescription>{t.settings.telegram.sub}</CardDescription>
            </div>
            <Switch checked={tg.enabled} aria-label={t.settings.telegram.title} onCheckedChange={(v) => setTg({ ...tg, enabled: v })} />
          </CardHeader>
          <CardContent className="grid gap-3 @2xl/main:grid-cols-2">
            <Field label={t.settings.telegram.token} hint={s.telegram.has_token ? t.settings.telegram.tokenSaved : undefined}>
              <Input type="password" placeholder={s.telegram.has_token ? t.settings.telegram.tokenKeep : t.settings.telegram.tokenFrom} value={tg.token} onChange={(e) => setTg({ ...tg, token: e.target.value })} />
            </Field>
            <Field label={t.settings.telegram.chatId}>
              <Input value={tg.chat_id} onChange={(e) => setTg({ ...tg, chat_id: e.target.value })} />
            </Field>
          </CardContent>
        </Card>
      </Page>
    </>
  )
}

function NotifyCard() {
  const t = useT()
  const on = useSystemEnabled()
  const ok = systemSupported()
  const blocked = ok && Notification.permission === 'denied'
  const toggle = async (v: boolean) => {
    if (!v) return disableSystem()
    if (!(await enableSystem())) toast.error(t.settings.notify.blockedToast)
  }
  return (
    <Card className="@3xl/main:col-span-2">
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base"><Bell className="size-4" /> {t.settings.notify.title}</CardTitle>
          <CardDescription>
            {t.settings.notify.sub}
            {' '}{t.settings.notify.subSystem}
          </CardDescription>
        </div>
        <Switch checked={on} aria-label={t.settings.notify.toggle} disabled={!ok || blocked} onCheckedChange={(v) => void toggle(v)} />
      </CardHeader>
      <CardContent className="grid gap-3 text-sm text-muted-foreground">
        {(!ok || blocked) && (
          <p>
            {!ok
              ? t.settings.notify.unsupported
              : t.settings.notify.blocked}
          </p>
        )}
        <div>
          <Button variant="outline" size="sm" onClick={() => void api.post('/api/events/test', {})}>{t.settings.notify.test}</Button>
          <span className="ml-2 text-xs">{t.settings.notify.testHint}</span>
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
