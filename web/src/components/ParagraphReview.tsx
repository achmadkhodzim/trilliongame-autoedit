import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, Play, RotateCcw, Scissors, Undo2, X } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api, type Job } from '@/lib/api'
import {
  applyPending, clipRange, verdictItems,
  type CPWord, type CutPart, type CutParts, type Pending, type PreviewState, type UnsurePart, type Verdict,
} from '@/lib/cutParts'
import { counts, keptBetween, nextUnjudged, paragraph, partLook, takeClock, type PartLook } from '@/lib/paragraph'
import { useLang, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** What the panel under the paragraph shows. */
type Panel =
  | { kind: 'part'; id: string }
  | { kind: 'unsure'; id: string }
  | { kind: 'word'; a: number; b: number | null }
  | { kind: 'mycut'; k: number }
  | null

const LOOK: Record<PartLook, string> = {
  unjudged: 'bg-warn/25 text-foreground line-through decoration-warn decoration-2',
  right: 'text-muted-foreground line-through decoration-muted-foreground/60',
  back: 'bg-ok/20 text-foreground',
  mine: 'bg-bad/10 text-bad line-through decoration-bad/70',
}

/** The Edit review tab: the whole take as one paragraph with every cut inline. Tap an AI cut to
 * judge it (wrong ones go back in), tap kept words to cut them. Verdicts go to /verdicts; changes
 * to the video are saved as timeline hand edits and re-rendered, and `onSaved` moves on to the
 * next video in the review queue. */
export function ParagraphReview({ job, videoRef, next, onSaved }: { job: Job; videoRef: RefObject<HTMLVideoElement | null>; next: boolean; onSaved: () => void }) {
  const t = useT()
  const lang = useLang()
  const c = t.jobDetail.cuts
  const qc = useQueryClient()
  const id = job.id
  const q = useQuery({
    queryKey: ['cut-parts', id, Math.floor(job.updated)],
    queryFn: () => api.get<CutParts>(`/api/jobs/${id}/cut-parts`),
    staleTime: Infinity,
  })
  const preview = usePreview(id, q.data?.preview)
  const [pending, setPending] = useState<Pending[]>([])
  const [judged, setJudged] = useState<Map<string, Verdict>>(new Map())
  const [panel, setPanel] = useState<Panel>(null)
  const [playing, setPlaying] = useState(false)

  const save = useMutation({
    mutationFn: async (d: CutParts) => {
      const items = verdictItems(d.parts, d.unsure ?? [], judged)
      if (items.length) await api.post(`/api/jobs/${id}/verdicts`, { items })
      if (!pending.length) return null
      return api.post<{ changed: boolean; job: Job }>(`/api/jobs/${id}/timeline`, { keep: applyPending(d.keep, d.words, pending, d.duration) })
    },
    onSuccess: (r) => {
      setJudged(new Map())
      setPending([])
      setPanel(null)
      if (r === null || !r.changed) {
        toast.success(r === null ? c.verdictsSaved : c.nothingChanged)
        qc.invalidateQueries({ queryKey: ['cut-parts', id] })
        return
      }
      qc.setQueryData(['job', id], r.job)
      qc.invalidateQueries({ queryKey: ['jobs'] })
      toast.success(c.saved)
      onSaved()
    },
    onError: (e) => toast.error((e as Error).message),
  })

  if (q.isLoading)
    return (
      <Card>
        <CardContent className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {c.loading}
        </CardContent>
      </Card>
    )
  if (!q.data) return <p className="text-sm text-bad">{c.loadFailed}</p>
  const d = q.data
  const unsure = d.unsure ?? []
  const busy = d.busy || job.status === 'queued' || job.status === 'running'
  const restored = new Set(pending.flatMap((p) => (p.kind === 'restore' ? [p.part.id] : [])))
  const verdictOf = (x: { id: string; verdict: Verdict | null }) => judged.get(x.id) ?? x.verdict
  const n = counts(d.parts, unsure, verdictOf, pending, restored)
  const dirty = pending.length > 0 || judged.size > 0
  const canPlay = preview.state !== 'no_source' && preview.state !== 'failed'
  const clock = (s: number) => takeClock(s, lang)
  /** word index -> the reviewer's unsaved cut (its index in `pending`) */
  const myCut = new Map<number, number>()
  pending.forEach((p, k) => { if (p.kind === 'cut') for (const i of p.words) myCut.set(i, k) })
  const unsureById = new Map(unsure.map((u) => [u.id, u]))
  const partById = new Map(d.parts.map((p) => [p.id, p]))

  const open = (p: Panel) => {
    setPlaying(false)
    setPanel(p)
  }
  const setVerdict = (key: string, v: Verdict | null) =>
    setJudged((m) => {
      const x = new Map(m)
      if (v) x.set(key, v)
      else x.delete(key)
      return x
    })
  const notRestore = (pid: string) => (x: Pending) => !(x.kind === 'restore' && x.part.id === pid)
  const notUnsure = (uid: string) => (x: Pending) => !(x.kind === 'cut' && x.unsure === uid)
  /** After a verdict, the next AI cut nobody judged yet (counting this verdict). */
  const goNext = (from: CutPart, v: Verdict) => {
    const after = (x: CutPart) => (x.id === from.id ? v : verdictOf(x))
    const nx = nextUnjudged(d.parts, after, from.id)
    open(nx ? { kind: 'part', id: nx.id } : null)
    // the panel sticks to the bottom of the screen: bring the next cut up above it
    if (nx) requestAnimationFrame(() => document.querySelector(`[data-part="${nx.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
  }
  const judgeCut = (p: CutPart, v: Verdict) => {
    setVerdict(p.id, v)
    setPending((xs) => {
      const rest = xs.filter(notRestore(p.id))
      return v === 'wrong' ? [...rest, { kind: 'restore', part: p }] : rest
    })
    goNext(p, v)
  }
  const judgeUnsure = (u: UnsurePart, v: Verdict) => {
    setVerdict(u.id, v)
    setPending((xs) => {
      const rest = xs.filter(notUnsure(u.id))
      return v === 'right' ? [...rest, { kind: 'cut', words: u.words, unsure: u.id }] : rest
    })
    open(null)
  }
  const toggleBack = (p: CutPart) => {
    setPending((xs) => (restored.has(p.id) ? xs.filter(notRestore(p.id)) : [...xs, { kind: 'restore', part: p }]))
    open(null)
  }
  const restRight = () =>
    setJudged((m) => {
      const x = new Map(m)
      for (const p of d.parts) if (p.by !== 'human' && !verdictOf(p)) x.set(p.id, 'right')
      return x
    })
  const seek = (w: CPWord, play: boolean) => {
    const v = videoRef.current
    if (!v || w.out == null) return
    v.currentTime = Math.max(0, w.out)
    if (play) void v.play().catch(() => {})
    else v.pause()
  }
  const tapWord = (w: CPWord, uid: string | null) => {
    const k = myCut.get(w.i)
    if (k !== undefined) {
      const p = pending[k]
      return open(p.kind === 'cut' && p.unsure ? { kind: 'unsure', id: p.unsure } : { kind: 'mycut', k })
    }
    if (panel?.kind === 'word' && panel.b === null && panel.a !== w.i) {
      setPanel({ kind: 'word', a: panel.a, b: w.i })
      return
    }
    if (uid) return open({ kind: 'unsure', id: uid })
    seek(w, false)
    open({ kind: 'word', a: w.i, b: null })
  }
  const cutRange = (idx: number[]) => {
    if (idx.length) setPending((xs) => [...xs, { kind: 'cut', words: idx }])
    open(null)
  }
  const kindLabel = (k: string, sub = '') => (c.kind[k] ?? k) + (sub ? ` · ${t.jobDetail.kind[sub as keyof typeof t.jobDetail.kind] ?? sub}` : '')
  const why = (p: CutPart) => (p.by === 'ai' && p.reason) || (p.rule && c.rule[p.rule]) || c.kindWhy[p.kind] || p.reason

  const playBtn = (s: number, e: number) =>
    canPlay && (
      <div className="grid gap-2">
        <Button variant="outline" size="sm" className="justify-self-start" disabled={preview.state !== 'ready'} onClick={() => setPlaying((x) => !x)}>
          {preview.state !== 'ready' ? <Loader2 className="animate-spin" /> : playing ? <X /> : <Play />}
          {preview.state !== 'ready' ? c.previewMaking : c.playAround}
        </Button>
        {playing && preview.state === 'ready' && (
          <ClipPlayer src={`/api/jobs/${id}/preview?v=${Math.floor(job.updated)}`} range={clipRange({ s, e }, d.duration)} />
        )}
      </div>
    )
  const sel = (on: boolean) => on && 'ring-2 ring-primary ring-offset-1 ring-offset-card'

  // ---- the paragraph
  const range = panel?.kind === 'word' ? [panel.a, panel.b ?? panel.a].sort((x, y) => x - y) : null
  const body = paragraph(d).map((tok, k) => {
    if (tok.t === 'pause')
      return (
        <span key={k} className="mx-0.5 inline-block rounded-full border border-dashed px-1.5 align-baseline text-[0.7rem] leading-5 text-muted-foreground">
          {c.pause(tok.sec.toFixed(1).replace('.', lang === 'id' ? ',' : '.'))}
        </span>
      )
    if (tok.t === 'filler')
      return <span key={k} className="text-muted-foreground/50 line-through">{tok.words.map((w) => w.w).join(' ')} </span>
    if (tok.t === 'part') {
      const p = tok.part
      const look = partLook(p, verdictOf(p), restored.has(p.id))
      const on = panel?.kind === 'part' && panel.id === p.id
      return (
        <span key={k}>
          <button type="button" data-part={p.id} onClick={() => open(on ? null : { kind: 'part', id: p.id })} className={cn('rounded px-0.5 text-left', LOOK[look], sel(on))}>
            {tok.words.map((w) => w.w).join(' ')}
          </button>{' '}
        </span>
      )
    }
    const w = tok.w
    const mine = myCut.has(w.i)
    const inRange = range != null && w.i >= range[0] && w.i <= range[1]
    const onUnsure = panel?.kind === 'unsure' && tok.unsure === panel.id
    const onMine = panel?.kind === 'mycut' && myCut.get(w.i) === panel.k
    return (
      <span key={k}>
        <button
          type="button"
          onClick={() => tapWord(w, tok.unsure)}
          className={cn(
            'rounded-sm',
            tok.unsure && !mine && 'underline decoration-warn decoration-dotted decoration-2 underline-offset-4',
            mine && LOOK.mine,
            (inRange || onUnsure || onMine) && 'bg-primary/15',
          )}
        >
          {w.w}
        </button>{' '}
      </span>
    )
  })

  // ---- the panel
  let panelEl = null
  if (panel?.kind === 'part' && partById.has(panel.id)) {
    const p = partById.get(panel.id)!
    const back = restored.has(p.id)
    const v = verdictOf(p)
    panelEl = (
      <>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium tabular-nums">{c.atSec(clock(p.s))}</span>
          <Badge variant="secondary">{kindLabel(p.kind, p.sub)}</Badge>
          {p.by !== 'human' && <Badge variant="outline">{p.by === 'ai' ? c.byAi : c.byRule}</Badge>}
        </div>
        <p className={cn('break-words text-sm', back ? 'text-foreground' : 'line-through decoration-bad/60')}>“{p.text}”</p>
        {(back || why(p)) && <p className="text-xs text-muted-foreground">{back ? c.willReturn : why(p)}</p>}
        {playBtn(p.s, p.e)}
        {p.by === 'human' ? (
          <Button variant={back ? 'ghost' : 'secondary'} size="sm" className="justify-self-start" disabled={busy} onClick={() => toggleBack(p)}>
            {back ? <><Undo2 /> {c.undo}</> : <><RotateCcw /> {c.putBack}</>}
          </Button>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" variant={v === 'right' && !back ? 'default' : 'outline'} disabled={busy} onClick={() => judgeCut(p, 'right')}
              className={cn(v === 'right' && !back && 'bg-ok text-on-ok hover:bg-ok/90')}>
              <Check /> {c.right}
            </Button>
            <Button size="sm" variant={back ? 'default' : 'outline'} disabled={busy} onClick={() => judgeCut(p, 'wrong')}
              className={cn(back && 'bg-bad text-on-bad hover:bg-bad/90')}>
              <RotateCcw /> {c.wrong}
            </Button>
          </div>
        )}
      </>
    )
  } else if (panel?.kind === 'unsure' && unsureById.has(panel.id)) {
    const u = unsureById.get(panel.id)!
    const v = verdictOf(u)
    panelEl = (
      <>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium tabular-nums">{c.atSec(clock(u.s))}</span>
          <Badge variant="secondary">{c.unsureTitle}</Badge>
          <Badge variant="outline">{kindLabel(u.kind)}</Badge>
        </div>
        <p className="break-words text-sm">“{u.text}”</p>
        <p className="text-xs text-muted-foreground">{u.reason || c.unsureHelp}</p>
        {playBtn(u.s, u.e)}
        <div className="grid grid-cols-2 gap-2">
          <Button size="sm" variant={v === 'right' ? 'default' : 'outline'} disabled={busy} onClick={() => judgeUnsure(u, 'right')}
            className={cn(v === 'right' && 'bg-bad text-on-bad hover:bg-bad/90')}>
            <Scissors /> {c.cutIt}
          </Button>
          <Button size="sm" variant={v === 'wrong' ? 'default' : 'outline'} disabled={busy} onClick={() => judgeUnsure(u, 'wrong')}
            className={cn(v === 'wrong' && 'bg-ok text-on-ok hover:bg-ok/90')}>
            <Check /> {c.leaveIt}
          </Button>
        </div>
      </>
    )
  } else if (panel?.kind === 'word' && d.words[panel.a]) {
    const a = d.words[panel.a]
    if (panel.b === null) {
      panelEl = (
        <>
          <span className="text-sm font-medium tabular-nums">{c.atSec(clock(a.s))} · “{a.w}”</span>
          <p className="text-xs text-muted-foreground">{c.pickEnd}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={a.out == null} onClick={() => seek(a, true)}><Play /> {c.playFrom}</Button>
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => cutRange([a.i])}><Scissors /> {c.cutThis}</Button>
          </div>
        </>
      )
    } else {
      const idx = keptBetween(d.words, panel.a, panel.b)
      const lo = d.words[Math.min(panel.a, panel.b)]
      const hi = d.words[Math.max(panel.a, panel.b)]
      panelEl = (
        <>
          <span className="text-sm font-medium tabular-nums">{c.range(clock(lo.s), clock(hi.e), idx.length)}</span>
          <p className="break-words text-sm">“{idx.map((i) => d.words[i].w).join(' ')}”</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="destructive" disabled={busy || !idx.length} onClick={() => cutRange(idx)}><Scissors /> {c.cutThis}</Button>
            <Button size="sm" variant="outline" disabled={lo.out == null} onClick={() => seek(lo, true)}><Play /> {c.playFrom}</Button>
          </div>
        </>
      )
    }
  } else if (panel?.kind === 'mycut' && pending[panel.k]?.kind === 'cut') {
    const p = pending[panel.k] as Extract<Pending, { kind: 'cut' }>
    const k = panel.k
    const ws = p.words.map((i) => d.words[i]).filter(Boolean)
    panelEl = (
      <>
        <span className="text-sm font-medium tabular-nums">{ws.length > 0 && c.range(clock(ws[0].s), clock(ws[ws.length - 1].e), ws.length)}</span>
        <p className="break-words text-sm text-bad line-through decoration-bad/60">“{ws.map((w) => w.w).join(' ')}”</p>
        <p className="text-xs text-muted-foreground">{c.youCut}</p>
        <Button size="sm" variant="outline" className="justify-self-start" onClick={() => { setPending((xs) => xs.filter((_, j) => j !== k)); open(null) }}>
          <Undo2 /> {c.uncut}
        </Button>
      </>
    )
  }

  return (
    <Card>
      <CardHeader className="gap-1">
        <CardTitle className="text-base">{c.title}</CardTitle>
        <p className="text-xs text-muted-foreground">{c.header(n.ai, n.open, n.mine)}</p>
        <p className="text-xs text-muted-foreground">{c.help}</p>
      </CardHeader>
      <CardContent className="grid gap-3">
        <p className="break-words text-[0.95rem] leading-8">{body}</p>
        {panelEl && (
          <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 grid gap-2 rounded-lg border bg-card p-3 shadow-m3 md:bottom-3">
            <button type="button" aria-label={c.close} onClick={() => open(null)} className="absolute right-2 top-2 rounded p-1 text-muted-foreground hover:bg-accent">
              <X className="size-4" />
            </button>
            {panelEl}
          </div>
        )}
        {busy && <p className="text-xs text-muted-foreground">{c.busy}</p>}
        {!busy && (n.open > 0 || dirty) && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            {d.parts.some((p) => p.by !== 'human' && !verdictOf(p)) && (
              <Button size="sm" variant="ghost" onClick={restRight}><Check /> {c.restRight}</Button>
            )}
            {dirty && (
              <>
                <Button className="ml-auto" disabled={save.isPending} onClick={() => save.mutate(d)}>
                  {save.isPending && <Loader2 className="animate-spin" />}
                  {pending.length ? (next ? c.saveNext : c.saveRender) : c.saveVerdicts}
                </Button>
                <Button variant="ghost" disabled={save.isPending} onClick={() => { setPending([]); setJudged(new Map()); open(null) }}>{c.discard}</Button>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** The take's preview copy: made when first needed, then polled until ready. */
function usePreview(id: string, initial: PreviewState | undefined): PreviewState {
  const started = useRef(false)
  const [kick, setKick] = useState(false)
  const st = useQuery({
    queryKey: ['preview-status', id],
    queryFn: () => api.get<PreviewState>(`/api/jobs/${id}/preview/status`),
    enabled: kick || initial?.state === 'making',
    refetchInterval: (q) => (q.state.data?.state === 'ready' || q.state.data?.state === 'failed' || q.state.data?.state === 'no_source' ? false : 2000),
  })
  useEffect(() => {
    if (initial?.state !== 'none' || started.current) return
    started.current = true
    api.post(`/api/jobs/${id}/preview`).then(() => setKick(true)).catch(() => setKick(true))
  }, [id, initial?.state])
  return st.data ?? initial ?? { state: 'none', error: null }
}

/** Plays `range` of the preview once (the reviewer can replay with the controls). */
function ClipPlayer({ src, range: [s, e] }: { src: string; range: [number, number] }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    const start = () => {
      v.currentTime = s
      void v.play().catch(() => {})
    }
    const stop = () => {
      if (v.currentTime >= e) v.pause()
    }
    const replay = () => {
      if (v.currentTime >= e - 0.05 || v.currentTime < s - 0.05) v.currentTime = s
    }
    if (v.readyState >= 1) start()
    else v.addEventListener('loadedmetadata', start, { once: true })
    v.addEventListener('timeupdate', stop)
    v.addEventListener('play', replay)
    return () => {
      v.removeEventListener('loadedmetadata', start)
      v.removeEventListener('timeupdate', stop)
      v.removeEventListener('play', replay)
      v.pause()
    }
  }, [s, e])
  return <video ref={ref} src={src} controls playsInline preload="auto" className="mx-auto aspect-[9/16] w-40 rounded-md bg-black object-contain" />
}
