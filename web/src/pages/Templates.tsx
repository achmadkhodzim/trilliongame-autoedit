import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Eye, EyeOff, Loader2, Music, Plus, RotateCcw, Save, Trash2, Upload } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { ScrollRow } from '@/components/ScrollRow'
import { Segmented } from '@/components/Segmented'
import { Field, Page, PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { api, upload, type Dict, type FileItem, type Job, type Template } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const SYSTEM_FONTS = ['Arial Black', 'Impact', 'Arial', 'Segoe UI Black', 'Segoe UI', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia']

const VOICE_MODES = ['off', 'auto', 'always'] as const
type VoiceMode = (typeof VOICE_MODES)[number]
/** How far DeepFilterNet may push the noise down, in dB (medium was picked by ear on a take with a loud AC). */
const VOICE_STRENGTH = { gentle: 12, medium: 24, strong: 100 } as const
type VoiceStrength = keyof typeof VOICE_STRENGTH
const strengthOf = (db: number): VoiceStrength => (db <= 16 ? 'gentle' : db <= 50 ? 'medium' : 'strong')

function merge(a: Dict, b: Dict): Dict {
  const out: Dict = structuredClone(a)
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && typeof out[k] === 'object' ? merge(out[k], v) : v
  }
  return out
}

/** Keys of `cur` that differ from `base` (the overlay we store). */
function diff(cur: Dict, base: Dict): Dict {
  const out: Dict = {}
  for (const [k, v] of Object.entries(cur)) {
    const b = base?.[k]
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const d = diff(v, b || {})
      if (Object.keys(d).length) out[k] = d
    } else if (JSON.stringify(v) !== JSON.stringify(b)) out[k] = v
  }
  return out
}

export default function Templates() {
  const m = useT() // UI strings (`t` is the template)
  const qc = useQueryClient()
  const base = useQuery({ queryKey: ['tpl-base'], queryFn: () => api.get<Dict>('/api/templates/base') })
  const list = useQuery({ queryKey: ['templates'], queryFn: () => api.get<Template[]>('/api/templates') })
  const bgm = useQuery({ queryKey: ['bgm'], queryFn: () => api.get<FileItem[]>('/api/bgm') })
  const fonts = useQuery({ queryKey: ['fonts'], queryFn: () => api.get<FileItem[]>('/api/fonts') })
  const jobs = useQuery({ queryKey: ['jobs'], queryFn: () => api.get<Job[]>('/api/jobs') })
  const sample = jobs.data?.find((j) => j.n_thumbs > 0)

  const [name, setName] = useState('default')
  const [t, setT] = useState<Dict | null>(null)
  const [dirty, setDirty] = useState(false)
  const [mode, setMode] = useState<'video' | 'cover'>('video')
  const [cta, setCta] = useState(false)
  const [tab, setTab] = useState('captions')
  const pw = usePreviewWidth()
  const pick = (k: string) => {
    setTab(k)
    setMode(k === 'cover' ? 'cover' : 'video')
    setCta(k === 'cta')
  }

  const current = list.data?.find((x) => x.name === name)
  useEffect(() => {
    if (base.data && current) {
      setT(merge(base.data, current.overlay))
      setDirty(false)
    }
  }, [base.data, current])

  const set = (path: string, value: unknown) => {
    setT((prev) => {
      const next = structuredClone(prev!) as Dict
      const keys = path.split('.')
      let o = next
      keys.slice(0, -1).forEach((k) => (o = o[k] ??= {}))
      o[keys[keys.length - 1]] = value
      return next
    })
    setDirty(true)
    if (path.startsWith('cover.')) setMode('cover')
  }
  const get = (path: string) => path.split('.').reduce<Dict | undefined>((o, k) => o?.[k], t ?? undefined) as any // eslint-disable-line @typescript-eslint/no-explicit-any

  const save = useMutation({
    mutationFn: (as: string) => api.put(`/api/templates/${encodeURIComponent(as)}`, diff(t!, base.data!)),
    onSuccess: async (_, as) => {
      await qc.invalidateQueries({ queryKey: ['templates'] })
      setName(as)
      setDirty(false)
      toast.success(m.templates.savedAs(as))
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const remove = useMutation({
    mutationFn: () => api.del(`/api/templates/${encodeURIComponent(name)}`),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['templates'] })
      setName('default')
    },
  })
  const reset = useMutation({
    mutationFn: () => api.del('/api/templates/default'),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['templates'] })
      toast.success(m.templates.defaultReset)
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const saveAs = () => {
    const n = prompt(m.templates.namePrompt, name === 'default' ? m.templates.myStyle : m.templates.copyName(name))?.trim()
    if (n) save.mutate(n)
  }

  if (!t || !base.data) return <PageHeader title={m.templates.title} sub={m.common.loading} />
  const builtin = name === 'default'
  const voiceMode: VoiceMode = VOICE_MODES.includes(get('voice.mode')) ? get('voice.mode') : 'off'
  const sections = [
    { key: 'captions', label: m.templates.tabs.captions, on: get('captions.enabled'), node: (
          <Section title={m.templates.captions.title} desc={m.templates.captions.desc} on={get('captions.enabled')} onToggle={(v) => set('captions.enabled', v)}>
            <div className="grid gap-4 @md:grid-cols-2">
              <Field label={m.templates.captions.font} hint={m.templates.captions.fontHint}>
                <FontSelect value={get('captions.font')} fonts={fonts.data || []} onChange={(v) => set('captions.font', v)} onUploaded={() => qc.invalidateQueries({ queryKey: ['fonts'] })} />
              </Field>
              <Num label={m.templates.captions.size} path="captions.size" min={40} max={140} step={2} get={get} set={set} />
              <Num label={m.templates.captions.position} path="captions.y" min={0} max={1} step={0.01} get={get} set={set} fmt={(v) => `${Math.round(v * 100)}%`} />
              <Num label={m.templates.captions.sideMargin} path="captions.side_margin" min={0} max={250} step={5} get={get} set={set} fmt={(v) => `${v}px`} />
              <Num label={m.templates.captions.wordSpacing} path="captions.word_spacing" min={0} max={80} step={1} get={get} set={set} fmt={(v) => `+${v}px`} />
              <Num label={m.templates.captions.wordsPerLine} path="captions.max_words" min={1} max={6} step={1} get={get} set={set} />
              <Num label={m.templates.captions.outline} path="captions.outline" min={0} max={12} step={1} get={get} set={set} />
              <Color label={m.templates.captions.text} path="captions.primary_color" get={get} set={set} />
              <Color label={m.templates.captions.currentWord} path="captions.highlight_color" get={get} set={set} />
              <Color label={m.templates.captions.keywords} path="captions.emphasis_color" get={get} set={set} />
              <Color label={m.templates.captions.outlineColor} path="captions.outline_color" get={get} set={set} />
              <Toggle label={m.templates.captions.uppercase} path="captions.uppercase" get={get} set={set} />
              <Toggle label={m.templates.captions.pop} path="captions.pop" get={get} set={set} />
            </div>
          </Section>
    ) },
    { key: 'cover', label: m.templates.tabs.cover, on: get('cover.enabled'), node: (
          <Section title={m.templates.cover.title} desc={m.templates.cover.desc} on={get('cover.enabled')} onToggle={(v) => set('cover.enabled', v)}>
            <div className="grid gap-4 @md:grid-cols-2">
              <Num label={m.templates.cover.blur} path="cover.blur" min={0} max={80} step={2} get={get} set={set} fmt={(v) => (v === 0 ? m.templates.cover.sharp : `${v}px`)} />
              <Field label={m.templates.cover.photo} hint={m.templates.cover.photoHint}>
                <Toggle label={m.templates.cover.endPose} path="thumbnails.end_pose" get={get} set={set} />
              </Field>
            </div>
          </Section>
    ) },
    { key: 'zoom', label: m.templates.tabs.zoom, on: get('zoom.enabled'), node: (
          <Section title={m.templates.zoom.title} desc={m.templates.zoom.desc} on={get('zoom.enabled')} onToggle={(v) => set('zoom.enabled', v)}>
            <div className="grid gap-4 @md:grid-cols-2">
              <Num label={m.templates.zoom.strength} path="zoom.amount" min={1} max={1.35} step={0.01} get={get} set={set} fmt={(v) => `${Math.round((v - 1) * 100)}%`} />
              <Num label={m.templates.zoom.every} path="zoom.every" min={1} max={4} step={1} get={get} set={set} />
              <Num label={m.templates.zoom.speed} path="zoom.ramp" min={0} max={1} step={0.05} get={get} set={set} fmt={(v) => (v > 0 ? m.templates.zoom.easesIn(v) : m.templates.zoom.instant)} />
              <Toggle label={m.templates.zoom.follow} path="zoom.follow_product" get={get} set={set} />
            </div>
          </Section>
    ) },
    { key: 'hook', label: m.templates.tabs.hook, on: get('hook.enabled'), node: (
          <Section title={m.templates.hook.title} desc={m.templates.hook.desc} on={get('hook.enabled')} onToggle={(v) => set('hook.enabled', v)}>
            <div className="grid gap-4 @md:grid-cols-2">
              <Field label={m.templates.hook.pickBy} hint={m.templates.hook.weights(Math.round(get('hook.weight_text') * 100), Math.round(get('hook.weight_product') * 100))}>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span>{m.templates.hook.visual}</span>
                  <Slider
                    value={[get('hook.weight_text')]}
                    min={0}
                    max={1}
                    step={0.05}
                    onValueChange={([v]) => {
                      set('hook.weight_text', Math.round(v * 100) / 100)
                      set('hook.weight_product', Math.round((1 - v) * 100) / 100)
                    }}
                  />
                  <span>{m.templates.hook.audio}</span>
                </div>
              </Field>
              <Num label={m.templates.hook.maxLen} path="hook.max_len" min={2} max={6} step={0.5} get={get} set={set} fmt={(v) => `${v}s`} />
              <Toggle label={m.templates.hook.flash} path="hook.flash" get={get} set={set} />
            </div>
          </Section>
    ) },
    { key: 'cta', label: m.templates.tabs.cta, on: get('cta.enabled'), node: (
          <Section title={m.templates.cta.title} desc={m.templates.cta.desc} on={get('cta.enabled')} onToggle={(v) => set('cta.enabled', v)}>
            <div className="grid gap-4 @md:grid-cols-2">
              <Field label={m.templates.cta.text}>
                <Input value={get('cta.text') || ''} onChange={(e) => set('cta.text', e.target.value)} />
              </Field>
              <Field label={m.templates.cta.smallText}>
                <Input value={get('cta.subtext') || ''} onChange={(e) => set('cta.subtext', e.target.value)} />
              </Field>
              <Color label={m.templates.cta.color} path="cta.color" get={get} set={set} />
              <Num label={m.templates.cta.duration} path="cta.duration" min={1} max={5} step={0.5} get={get} set={set} fmt={(v) => `${v}s`} />
            </div>
          </Section>
    ) },
    { key: 'voice', label: m.templates.tabs.voice, on: (get('voice.mode') ?? 'off') !== 'off', node: (
          <Section title={m.templates.voice.title} desc={m.templates.voice.desc}>
            <div className="grid gap-4 @md:grid-cols-2">
              <Field label={m.templates.voice.when}>
                <Segmented
                  label={m.templates.voice.when}
                  value={voiceMode}
                  onChange={(v) => set('voice.mode', v)}
                  options={VOICE_MODES.map((v) => ({ value: v, label: m.templates.voice.modes[v] }))}
                />
                <p className="text-xs text-muted-foreground">{m.templates.voice.whenHint[voiceMode]}</p>
              </Field>
              {voiceMode !== 'off' && (
                <Field label={m.templates.voice.strength}>
                  <Segmented
                    label={m.templates.voice.strength}
                    value={strengthOf(get('voice.strength_db'))}
                    onChange={(v) => set('voice.strength_db', VOICE_STRENGTH[v])}
                    options={(Object.keys(VOICE_STRENGTH) as VoiceStrength[]).map((v) => ({ value: v, label: m.templates.voice.strengths[v] }))}
                  />
                  <p className="text-xs text-muted-foreground">{m.templates.voice.strengthHint}</p>
                </Field>
              )}
            </div>
          </Section>
    ) },
    { key: 'bgm', label: m.templates.tabs.bgm, on: get('bgm.enabled'), node: (
          <Section title={m.templates.bgm.title} desc={m.templates.bgm.desc} on={get('bgm.enabled')} onToggle={(v) => set('bgm.enabled', v)}>
            <div className="grid gap-4 @md:grid-cols-2">
              <Field label={m.templates.bgm.track}>
                <BgmSelect value={get('bgm.file') || ''} files={bgm.data || []} onChange={(v) => set('bgm.file', v || null)} onUploaded={() => qc.invalidateQueries({ queryKey: ['bgm'] })} />
              </Field>
              <Num label={m.templates.bgm.volume} path="bgm.volume_db" min={-35} max={-6} step={1} get={get} set={set} fmt={(v) => `${v} dB`} />
            </div>
          </Section>
    ) },
  ]
  const active = sections.find((x) => x.key === tab) ?? sections[0]


  return (
    <>
      <PageHeader title={m.templates.title} sub={m.templates.sub}>
        {dirty && (
          <Button size="sm" disabled={save.isPending} onClick={() => save.mutate(name)}>
            {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} {m.common.save}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={saveAs}>
          {builtin ? <Plus /> : <Copy />} {builtin ? m.templates.saveAsNew : m.templates.duplicate}
        </Button>
      </PageHeader>
      <Page className="grid grid-cols-[minmax(0,1fr)] gap-4 @3xl/main:grid-cols-[minmax(0,1fr)_auto] @3xl/main:items-start">
        <div className="@container order-2 grid min-w-0 content-start gap-4 @3xl/main:order-1">
          <div className="flex flex-wrap items-center gap-2">
            {(list.data || []).map((x) => (
              <button
                key={x.name}
                onClick={() => {
                  if (dirty && !confirm(m.templates.discardAsk)) return
                  setName(x.name)
                }}
                className={cn('rounded-full border px-3 py-1 text-sm', x.name === name ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground')}
              >
                {x.name === 'default' ? m.templates.defaultName : x.name}
              </button>
            ))}
            {!builtin && (
              <Button variant="ghost" size="sm" className="ml-auto text-bad" onClick={() => confirm(m.templates.deleteAsk(name)) && remove.mutate()}>
                <Trash2 /> {m.common.delete}
              </Button>
            )}
            {builtin && current?.customized && (
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto text-bad"
                disabled={reset.isPending}
                onClick={() => confirm(m.templates.resetAsk) && reset.mutate()}
              >
                <RotateCcw /> {m.templates.resetToBuiltin}
              </Button>
            )}
          </div>
          {builtin && (
            <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
              {m.templates.defaultNote}
            </p>
          )}

          <ScrollRow active={active.key} className="-mx-1 bg-background/95 backdrop-blur @3xl/main:sticky @3xl/main:top-16 @3xl/main:z-20" innerClassName="px-1 py-1">
            {sections.map((x) => (
              <button
                key={x.key}
                data-active={x.key === active.key}
                onClick={() => pick(x.key)}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm',
                  x.key === active.key ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span className={cn('size-1.5 rounded-full', x.on ? 'bg-ok' : 'bg-muted-foreground/40')} />
                {x.label}
              </button>
            ))}
          </ScrollRow>
          {active.node}
        </div>

        <div className="sticky top-14 z-30 order-1 -mx-4 border-b bg-background/95 px-4 pb-2 backdrop-blur @3xl/main:order-2 @3xl/main:mx-0 @3xl/main:border-0 @3xl/main:bg-transparent @3xl/main:p-0 @3xl/main:backdrop-blur-none @3xl/main:sticky @3xl/main:top-20">
          <Preview
            t={t}
            mode={mode}
            onMode={setMode}
            cta={cta}
            onCta={setCta}
            zoom={tab === 'zoom'}
            width={pw}
            bg={sample ? `/api/jobs/${sample.id}/frame/${sample.chosen_thumb ?? 0}` : null}
            cover={{ title: sample?.cover?.title || 'HEURA HER', tagline: sample?.cover ? sample.cover.tagline : 'jangan kehabisan promonya' }}
          />
        </div>
      </Page>
    </>
  )
}

/** Preview width: fits the screen height beside the controls (md+), small and pinned on phones. */
function usePreviewWidth() {
  const calc = () =>
    window.innerWidth >= 768
      ? Math.round(Math.max(170, Math.min(300, ((window.innerHeight - 200) * 9) / 16, (window.innerWidth - 224 - 64) * 0.4)))
      : 130
  const [w, setW] = useState(calc)
  useEffect(() => {
    const f = () => setW(calc())
    window.addEventListener('resize', f)
    return () => window.removeEventListener('resize', f)
  }, [])
  return w
}

type GetSet = { get: (p: string) => any; set: (p: string, v: unknown) => void } // eslint-disable-line @typescript-eslint/no-explicit-any

function Section({ title, desc, on, onToggle, children }: { title: string; desc?: string; on?: boolean; onToggle?: (v: boolean) => void; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">{title}</CardTitle>
          {desc && <CardDescription>{desc}</CardDescription>}
        </div>
        {onToggle && <Switch checked={!!on} onCheckedChange={onToggle} />}
      </CardHeader>
      {on !== false && <CardContent>{children}</CardContent>}
    </Card>
  )
}

function Num({ label, path, min, max, step, fmt, get, set }: GetSet & { label: string; path: string; min: number; max: number; step: number; fmt?: (v: number) => string }) {
  const v = Number(get(path))
  return (
    <Field label={label} hint={fmt ? fmt(v) : String(v)}>
      <Slider value={[v]} min={min} max={max} step={step} onValueChange={([x]) => set(path, Math.round(x * 1000) / 1000)} />
    </Field>
  )
}

function Color({ label, path, get, set }: GetSet & { label: string; path: string }) {
  const v = get(path) || '#FFFFFF'
  return (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <input type="color" value={v} onChange={(e) => set(path, e.target.value.toUpperCase())} className="h-9 w-12 cursor-pointer rounded border bg-transparent" />
        <Input value={v} onChange={(e) => set(path, e.target.value)} className="font-mono uppercase" />
      </div>
    </Field>
  )
}

function Toggle({ label, path, get, set }: GetSet & { label: string; path: string }) {
  return (
    <label className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
      {label}
      <Switch checked={!!get(path)} onCheckedChange={(v) => set(path, v)} />
    </label>
  )
}

function FontSelect({ value, fonts, onChange, onUploaded }: { value: string; fonts: FileItem[]; onChange: (v: string) => void; onUploaded: () => void }) {
  const m = useT()
  const ref = useRef<HTMLInputElement>(null)
  // GUESS: an uploaded font's family name matches its file name (e.g. Montserrat-Black.ttf -> "Montserrat Black").
  const uploaded = fonts.map((f) => f.name.replace(/\.(ttf|otf)$/i, '').replace(/[-_]+/g, ' '))
  const all = [...new Set([...SYSTEM_FONTS, ...uploaded, value])]
  return (
    <div className="flex gap-2">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="flex-1">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {all.map((f) => (
            <SelectItem key={f} value={f}>
              <span style={{ fontFamily: f }}>{f}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <input
        ref={ref}
        type="file"
        accept=".ttf,.otf"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0]
          if (!f) return
          try {
            await upload('/api/fonts', [f], 'files')
            onUploaded()
            onChange(f.name.replace(/\.(ttf|otf)$/i, '').replace(/[-_]+/g, ' '))
            toast.success(m.templates.fontUploaded)
          } catch (err) {
            toast.error((err as Error).message)
          }
        }}
      />
      <Button variant="outline" size="icon" onClick={() => ref.current?.click()} aria-label={m.templates.uploadFont}>
        <Upload />
      </Button>
    </div>
  )
}

function BgmSelect({ value, files, onChange, onUploaded }: { value: string; files: FileItem[]; onChange: (v: string) => void; onUploaded: () => void }) {
  const m = useT()
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <Select value={value || '__none'} onValueChange={(v) => onChange(v === '__none' ? '' : v)}>
          <SelectTrigger className="flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__none">{m.templates.bgm.none}</SelectItem>
            {files.map((f) => (
              <SelectItem key={f.name} value={f.name}>{f.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <input
          ref={ref}
          type="file"
          accept="audio/*"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0]
            if (!f) return
            try {
              const [n] = await upload('/api/bgm', [f], 'files')
              onUploaded()
              onChange(n)
              toast.success(m.templates.bgm.uploaded)
            } catch (err) {
              toast.error((err as Error).message)
            }
          }}
        />
        <Button variant="outline" size="icon" onClick={() => ref.current?.click()} aria-label={m.templates.bgm.upload}>
          <Music />
        </Button>
      </div>
      {value && <audio src={`/api/bgm/${encodeURIComponent(value)}`} controls className="h-8 w-full" />}
    </div>
  )
}

/** 9:16 phone preview with TikTok/Reels UI safe zones. Sizes are in 1080x1920 output pixels. */
function Preview({ t, bg, cover, mode, onMode, cta, onCta, zoom, width }: { t: Dict; bg: string | null; cover: { title: string; tagline: string | null }; mode: 'video' | 'cover'; onMode: (m: 'video' | 'cover') => void; cta: boolean; onCta: (v: boolean) => void; zoom?: boolean; width: number }) {
  const m = useT() // UI strings (`t` is the template)
  const [zones, setZones] = useState(true)
  const W = width
  const s = W / 1080
  const c = t.captions
  const words = useMemo(() => {
    const w = ['ini', 'parfum', 'wangi', 'banget', 'diskon', '50%']
    return w.slice(0, Math.max(1, Math.min(c.max_words, 3)))
  }, [c.max_words])
  const margin = Number(c.side_margin ?? 0)
  const spacing = Number(c.word_spacing ?? 0)
  // Show the side-margin guides for a moment whenever the margin slider moves.
  const [guides, setGuides] = useState(false)
  const firstMargin = useRef(true)
  useEffect(() => {
    if (firstMargin.current) {
      firstMargin.current = false
      return
    }
    setGuides(true)
    const id = setTimeout(() => setGuides(false), 1500)
    return () => clearTimeout(id)
  }, [margin])
  // Zoom tab: a jump-cut loop over the sample frame, zooming every Nth cut like the engine.
  const z = t.zoom || {}
  const every = Math.max(1, Number(z.every ?? 2))
  const amount = Number(z.amount ?? 1.12)
  const ramp = Number(z.ramp ?? 0)
  const nCuts = Math.max(4, every * 2)
  const [cut, setCut] = useState(0)
  const [hold, setHold] = useState(false)
  const firstZoom = useRef(true)
  useEffect(() => {
    if (firstZoom.current) {
      firstZoom.current = false
      return
    }
    setCut(every - 1) // show a zoomed cut while the sliders move
    setHold(true)
    const id = setTimeout(() => setHold(false), 2000)
    return () => clearTimeout(id)
  }, [amount, every, ramp])
  useEffect(() => {
    if (!zoom || hold) return
    const id = setInterval(() => setCut((k) => (k + 1) % nCuts), 1000)
    return () => clearInterval(id)
  }, [zoom, hold, nCuts])
  const zoomed = !!zoom && z.enabled && (cut + 1) % every === 0
  // each zoomed cut starts unzoomed and eases in (ease-out cubic), like the render;
  // slider moves replay it once they settle
  const [scale, setScale] = useState(1)
  const [easing, setEasing] = useState(false)
  const [replay, setReplay] = useState(0)
  useEffect(() => {
    const id = setTimeout(() => setReplay((k) => k + 1), 250)
    return () => clearTimeout(id)
  }, [amount, ramp])
  useEffect(() => {
    setEasing(false)
    setScale(1)
    if (!zoomed) return
    const id = setTimeout(() => {
      setEasing(ramp > 0)
      setScale(amount)
    }, 40)
    return () => clearTimeout(id)
  }, [zoomed, cut, replay])
  const stroke = Math.max(0, c.outline * s * 1.4)
  const textStyle = {
    fontFamily: `"${c.font}", Arial Black, sans-serif`,
    fontSize: c.size * s,
    fontWeight: 900,
    lineHeight: 1.1,
    textTransform: c.uppercase ? 'uppercase' : 'none',
    WebkitTextStroke: `${stroke}px ${c.outline_color}`,
    paintOrder: 'stroke fill',
    textShadow: c.shadow ? `0 ${c.shadow * s * 2}px ${c.shadow * s * 2}px rgba(0,0,0,.6)` : undefined,
  } as const

  const tabs = (
    <div className="flex justify-center gap-1">
      {(['video', 'cover'] as const).map((v) => (
        <Button key={v} variant={mode === v ? 'secondary' : 'ghost'} size="sm" onClick={() => onMode(v)}>
          {v === 'video' ? m.templates.preview.video : m.templates.preview.cover}
        </Button>
      ))}
    </div>
  )
  if (mode === 'cover')
    return (
      <div className="mx-auto grid gap-2" style={{ width: Math.max(W, 220) }}>
        {tabs}
        <CoverPreview width={W} template={t.cover?.template || 'cover-frame'} photo={bg} title={cover.title} tagline={cover.tagline} blur={Number(t.cover?.blur ?? 40)} />
        <p className="hidden text-center text-[11px] text-muted-foreground @3xl/main:block">{m.templates.preview.liveCover}</p>
      </div>
    )

  return (
    <div className="mx-auto grid gap-2" style={{ width: Math.max(W, 220) }}>
      {tabs}
      <div className="relative mx-auto overflow-hidden rounded-2xl border bg-gradient-to-b from-zinc-700 to-zinc-900" style={{ width: W, height: W * (16 / 9) }}>
        {bg && <img src={bg} className="absolute inset-0 size-full object-cover" style={{ transform: `scale(${scale})`, transformOrigin: '50% 45%', transition: easing ? `transform ${ramp}s cubic-bezier(0.33, 1, 0.68, 1)` : 'none' }} alt="" />}
        {zoom && (
          <span className="absolute left-2 top-[10%] z-10 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
            {m.templates.preview.cutN(cut + 1)} · {zoomed ? `${m.templates.preview.zoomPct(Math.round((amount - 1) * 100))}${ramp > 0 ? ` · ${m.templates.preview.ease(ramp)}` : ''}` : m.templates.preview.noZoom}
          </span>
        )}
        {zones && !cta && (
          <>
            <div className="absolute inset-x-0 top-0 flex items-start justify-center bg-red-500/25 pt-1 text-[9px] text-white/80" style={{ height: '9%' }}>{m.templates.preview.topBar}</div>
            <div className="absolute inset-x-0 bottom-0 flex items-end justify-center bg-red-500/25 pb-1 text-[9px] text-white/80" style={{ height: '20%' }}>{m.templates.preview.bottomBar}</div>
            <div className="absolute right-0 flex items-center justify-center bg-red-500/25 text-[9px] text-white/80 [writing-mode:vertical-rl]" style={{ top: '40%', height: '40%', width: '12%' }}>{m.templates.preview.buttons}</div>
          </>
        )}
        {!cta && c.enabled && (
          <div
            className={`pointer-events-none absolute inset-y-0 border-x-2 border-dashed border-yellow-300 bg-yellow-300/10 transition-opacity duration-300 ${guides ? 'opacity-100' : 'opacity-0'}`}
            style={{ left: margin * s, right: margin * s }}
          >
            <span className="absolute left-1/2 top-[45%] -translate-x-1/2 rounded bg-black/70 px-1.5 py-0.5 text-[9px] text-yellow-200">{m.templates.preview.captionArea(margin)}</span>
          </div>
        )}
        {cta ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center" style={{ background: `rgba(0,0,0,${t.cta.dim})` }}>
            <span style={{ ...textStyle, fontSize: t.cta.size * s, color: t.cta.color }}>{t.cta.text}</span>
            <span style={{ ...textStyle, fontSize: t.cta.size * s * 0.55, color: '#fff' }}>{t.cta.subtext}</span>
          </div>
        ) : (
          c.enabled && (
            <div
              className="absolute flex flex-wrap justify-center text-center"
              style={{ top: (c.size * 0.65 + c.outline + c.y * (1920 - 2 * (c.size * 0.65 + c.outline))) * s, left: margin * s, right: margin * s, columnGap: `calc(0.25em + ${spacing * s}px)`, transform: 'translateY(-50%)', ...textStyle }}
            >
              {words.map((w, i) => (
                <span
                  key={i}
                  style={{
                    color: i === 1 ? c.highlight_color : /\d|diskon/.test(w) ? c.emphasis_color : c.primary_color,
                    transform: c.pop && i === 1 ? 'scale(1.1)' : undefined,
                    display: 'inline-block',
                  }}
                >
                  {w}
                </span>
              ))}
            </div>
          )
        )}
      </div>
      {zoom && (
        <div className="flex justify-center gap-1">
          {Array.from({ length: nCuts }).map((_, k) => {
            const zk = z.enabled && (k + 1) % every === 0
            return (
              <span
                key={k}
                className={cn('flex h-6 w-7 items-center justify-center rounded text-[10px]', zk ? 'bg-primary/25 text-primary' : 'bg-muted text-muted-foreground', k === cut && 'ring-2 ring-foreground')}
                title={zk ? m.templates.preview.zoomedCut : m.templates.preview.cut}
              >
                {zk ? 'Z' : k + 1}
              </span>
            )
          })}
        </div>
      )}
      <div className="flex justify-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => setZones(!zones)}>
          {zones ? <EyeOff /> : <Eye />} {m.templates.preview.safeZones}
        </Button>
        <Button variant={cta ? 'secondary' : 'ghost'} size="sm" onClick={() => onCta(!cta)}>
          {m.templates.preview.ctaCard}
        </Button>
      </div>
      <p className="hidden text-center text-[11px] text-muted-foreground @3xl/main:block">{m.templates.preview.approx}</p>
    </div>
  )
}

/** The real cover HTML template in a same-origin iframe (1080x1920 scaled to `width`), re-rendered live. */
function CoverPreview({ width, template, photo, title, tagline, blur }: { width: number; template: string; photo: string | null; title: string; tagline: string | null; blur: number }) {
  const m = useT()
  const ref = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!ready || !photo) return
    const id = setTimeout(() => {
      const w = ref.current?.contentWindow as (Window & { renderCover?: (a: unknown) => Promise<unknown> }) | null | undefined
      if (!w?.renderCover) return setErr(m.templates.preview.noRenderCover)
      w.renderCover({ photo: new URL(photo, location.href).href, title, tagline, options: { blur } })
        .then(() => setErr(''))
        .catch((e: Error) => setErr(e.message))
    }, 150)
    return () => clearTimeout(id)
  }, [ready, photo, title, tagline, blur, m])
  const s = width / 1080
  return (
    <div className="mx-auto overflow-hidden rounded-2xl border bg-zinc-900" style={{ width, height: width * (16 / 9) }}>
      <iframe
        ref={ref}
        key={template}
        title={m.templates.preview.frameTitle}
        src={`/api/covers/${encodeURIComponent(template)}/index.html`}
        onLoad={() => setReady(true)}
        style={{ width: 1080, height: 1920, border: 0, transform: `scale(${s})`, transformOrigin: 'top left' }}
      />
      {err && <p className="p-2 text-xs text-bad">{err}</p>}
    </div>
  )
}
