import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, Play, RotateCcw, Scissors, Undo2, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api, type Job } from '@/lib/api'
import {
  applyPending, clipRange, context, groupParts, outAt, runs, verdictItems, wordsNear,
  type CPWord, type CutPart, type CutParts, type Pending, type PreviewState, type UnsurePart, type Verdict,
} from '@/lib/cutParts'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
/** A time in the take, to a tenth: cuts a second apart stay apart. */
const clock1 = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`

/** Every speech cut the AI made, to judge right or wrong (wrong goes back in), the clauses the
 * AI held back ("AI unsure") to cut or leave, and "cut this" on the finished video. Verdicts go
 * to /verdicts; changes to the video are saved as timeline hand edits and re-rendered, and
 * `onSaved` moves on to the next video. */
export function CutFixes({ job, videoRef, next, onSaved }: { job: Job; videoRef: RefObject<HTMLVideoElement | null>; next: boolean; onSaved: () => void }) {
  const t = useT()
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
  const [playing, setPlaying] = useState<string | null>(null)
  const [chips, setChips] = useState<CPWord[] | null>(null)
  const [picked, setPicked] = useState<Set<number>>(new Set())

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
      if (r === null) {
        toast.success(c.verdictsSaved)
        qc.invalidateQueries({ queryKey: ['cut-parts', id] })
        return
      }
      if (!r.changed) {
        toast(c.nothingChanged)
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
  const cuts = pending.flatMap((p, k) => (p.kind === 'cut' && !p.unsure ? [{ k, words: p.words }] : []))
  const canPlay = preview.state !== 'no_source' && preview.state !== 'failed'
  const judgeable = [...d.parts.filter((p) => p.by !== 'human'), ...unsure]
  const verdictOf = (x: { id: string; verdict: Verdict | null }) => judged.get(x.id) ?? x.verdict
  const nJudged = judgeable.filter((x) => verdictOf(x)).length
  const dirty = pending.length > 0 || judged.size > 0

  const setVerdict = (key: string, v: Verdict | null) =>
    setJudged((m) => {
      const n = new Map(m)
      if (v) n.set(key, v)
      else n.delete(key)
      return n
    })
  const dropPending = (keep: (x: Pending) => boolean) => setPending((xs) => xs.filter(keep))
  const notRestore = (pid: string) => (x: Pending) => !(x.kind === 'restore' && x.part.id === pid)
  const notUnsure = (uid: string) => (x: Pending) => !(x.kind === 'cut' && x.unsure === uid)

  /** AI cut: right keeps it, wrong puts it back; tapping the chosen one again undoes it. */
  const judgeCut = (p: CutPart, v: Verdict) => {
    const again = judged.get(p.id) === v
    setVerdict(p.id, again ? null : v)
    dropPending(notRestore(p.id))
    if (v === 'wrong' && !again) setPending((xs) => [...xs, { kind: 'restore', part: p }])
  }
  /** AI unsure: right cuts it, wrong leaves it. */
  const judgeUnsure = (u: UnsurePart, v: Verdict) => {
    const again = judged.get(u.id) === v
    setVerdict(u.id, again ? null : v)
    dropPending(notUnsure(u.id))
    if (v === 'right' && !again) setPending((xs) => [...xs, { kind: 'cut', words: u.words, unsure: u.id }])
  }
  const toggleBack = (p: CutPart) =>
    restored.has(p.id) ? dropPending(notRestore(p.id)) : setPending((xs) => [...xs, { kind: 'restore', part: p }])
  const restRight = () =>
    setJudged((m) => {
      const n = new Map(m)
      for (const p of d.parts) if (p.by !== 'human' && !verdictOf(p)) n.set(p.id, 'right')
      return n
    })
  const seek = (s: number | null) => {
    const v = videoRef.current
    if (!v || s == null) return
    v.currentTime = Math.max(0, s - 1)
    void v.play().catch(() => {})
  }
  const openChips = () => {
    const v = videoRef.current
    v?.pause()
    setChips(wordsNear(d.words, v?.currentTime ?? 0))
    setPicked(new Set())
  }
  const addCut = () => {
    if (picked.size) setPending((xs) => [...xs, { kind: 'cut', words: [...picked].sort((a, b) => a - b) }])
    setChips(null)
  }
  const text = (idx: number[]) => runs(idx).map(([a, b]) => d.words.slice(a, b + 1).map((w) => w.w).join(' ')).join(' … ')
  const kindLabel = (k: string, sub = '') => (c.kind[k] ?? k) + (sub ? ` · ${t.jobDetail.kind[sub as keyof typeof t.jobDetail.kind] ?? sub}` : '')

  const head = (key: string, s: number, e: number, at: number | null, chipsEl: ReactNode, play = true) => (
    <div className="flex flex-wrap items-center gap-1.5">
      {play && canPlay && (
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={c.play}
          title={preview.state === 'ready' ? c.play : c.previewMaking}
          disabled={preview.state !== 'ready'}
          onClick={() => setPlaying(playing === key ? null : key)}
        >
          {preview.state === 'ready' ? playing === key ? <X /> : <Play /> : <Loader2 className="animate-spin" />}
        </Button>
      )}
      <span className="text-xs tabular-nums text-muted-foreground">{c.take(clock1(s))}</span>
      {at != null && (
        <button type="button" className="text-xs font-medium tabular-nums underline-offset-2 hover:underline" title={c.seek} onClick={() => seek(at)}>
          · {c.at(clock(at))}
        </button>
      )}
      {chipsEl}
      {playing === key && preview.state === 'ready' && (
        <div className="basis-full">
          <ClipPlayer src={`/api/jobs/${id}/preview?v=${Math.floor(job.updated)}`} range={clipRange({ s, e }, d.duration)} />
        </div>
      )}
    </div>
  )
  const sentence = (idx: number[], words: string, struck: boolean) => {
    const cx = context(d.words, idx)
    const side = (ws: CPWord[]) => ws.map((w) => <span key={w.i} className={cn(!w.kept && 'line-through decoration-muted-foreground/40')}>{w.w} </span>)
    return (
      <p className="break-words text-sm text-muted-foreground">
        {cx.before.length > 0 && '… '}
        {side(cx.before)}
        <span className={cn('font-medium', struck ? 'text-bad line-through decoration-bad/60' : 'rounded bg-warn/20 px-0.5 text-foreground')}>{words}</span>{' '}
        {side(cx.after)}
        {cx.after.length > 0 && '…'}
      </p>
    )
  }
  const verdictButtons = (v: Verdict | null, yes: string, no: string, onYes: () => void, onNo: () => void) => (
    <div className="grid grid-cols-2 gap-2">
      <Button size="sm" variant={v === 'right' ? 'default' : 'outline'} disabled={busy} onClick={onYes} className={cn(v === 'right' && 'bg-ok text-on-ok hover:bg-ok/90')}>
        <Check /> {yes}
      </Button>
      <Button size="sm" variant={v === 'wrong' ? 'default' : 'outline'} disabled={busy} onClick={onNo} className={cn(v === 'wrong' && 'bg-bad text-on-bad hover:bg-bad/90')}>
        <RotateCcw /> {no}
      </Button>
    </div>
  )

  return (
    <Card>
      <CardHeader className="gap-1">
        <CardTitle className="text-base">
          {c.title} {d.parts.length > 0 && <span className="font-normal text-muted-foreground">({d.parts.length})</span>}
        </CardTitle>
        <p className="text-xs text-muted-foreground">{d.parts.length ? c.help : c.none}</p>
      </CardHeader>
      <CardContent className="grid gap-3">
        {d.parts.length > 0 && (
          <ul className="grid gap-2">
            {groupParts(d.words, d.parts).map((g) => {
              const many = g.parts.length > 1
              const rows = g.parts.map((p) => {
                const human = p.by === 'human'
                const v = verdictOf(p)
                const back = restored.has(p.id)
                const why = p.by === 'ai' ? p.reason : p.rule ? c.rule[p.rule] ?? '' : ''
                return (
                  <div key={p.id} className={cn('grid gap-2 rounded-md border p-2', back && 'border-primary/40 bg-primary/5', v === 'right' && !back && 'border-ok/40', human && !back && 'opacity-75')}>
                    {many ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs tabular-nums text-muted-foreground">{c.take(clock1(p.s))}</span>
                        <Badge variant="secondary">{kindLabel(p.kind, p.sub)}</Badge>
                        {!human && <Badge variant="outline">{p.by === 'ai' ? c.byAi : c.byRule}</Badge>}
                      </div>
                    ) : head(p.id, p.s, p.e, g.at, (
                      <>
                        <Badge variant="secondary">{kindLabel(p.kind, p.sub)}</Badge>
                        {!human && <Badge variant="outline">{p.by === 'ai' ? c.byAi : c.byRule}</Badge>}
                      </>
                    ))}
                    {sentence(p.words, p.text, !back)}
                    {(back || why) && <p className="text-xs text-muted-foreground">{back ? c.willReturn : why}</p>}
                    {human ? (
                      <Button variant={back ? 'ghost' : 'secondary'} size="sm" className="justify-self-start" disabled={busy} onClick={() => toggleBack(p)}>
                        {back ? <><Undo2 /> {c.undo}</> : <><RotateCcw /> {c.putBack}</>}
                      </Button>
                    ) : (
                      verdictButtons(v, c.right, c.wrong, () => judgeCut(p, 'right'), () => judgeCut(p, 'wrong'))
                    )}
                  </div>
                )
              })
              if (!many) return <li key={g.key}>{rows}</li>
              return (
                <li key={g.key} className="grid gap-2 rounded-md border border-dashed p-2">
                  <div className="grid gap-1">
                    {head(g.key, g.s, g.e, g.at, null)}
                    <p className="text-xs text-muted-foreground">{c.stretch(g.parts.length, clock1(g.s), clock1(g.e))}</p>
                  </div>
                  {rows}
                </li>
              )
            })}
          </ul>
        )}
        {unsure.length > 0 && (
          <div className="grid gap-2 border-t pt-3">
            <div>
              <p className="text-sm font-medium">{c.unsureTitle} <span className="font-normal text-muted-foreground">({unsure.length})</span></p>
              <p className="text-xs text-muted-foreground">{c.unsureHelp}</p>
            </div>
            <ul className="grid gap-2">
              {unsure.map((u) => {
                const v = verdictOf(u)
                return (
                  <li key={u.id} className={cn('grid gap-2 rounded-md border border-dashed p-2', v === 'right' && 'border-bad/40 bg-bad/5')}>
                    {head(u.id, u.s, u.e, outAt(d.words, u.words), <Badge variant="secondary">{kindLabel(u.kind)}</Badge>)}
                    {sentence(u.words, u.text, v === 'right')}
                    {u.reason && <p className="text-xs text-muted-foreground">{u.reason}</p>}
                    {verdictButtons(v, c.cutIt, c.leaveIt, () => judgeUnsure(u, 'right'), () => judgeUnsure(u, 'wrong'))}
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        {cuts.length > 0 && (
          <ul className="grid gap-2">
            {cuts.map((x) => (
              <li key={x.k} className="flex items-center gap-2 rounded-md border border-bad/40 bg-bad/5 p-2 text-sm">
                <Scissors className="size-4 shrink-0 text-bad" />
                <div className="min-w-0 flex-1">
                  <p className="break-words">“{text(x.words)}”</p>
                  <p className="text-xs text-muted-foreground">{c.youCut}</p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setPending((xs) => xs.filter((_, k) => k !== x.k))}>
                  <Undo2 /> {c.undo}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {chips ? (
          <div className="grid gap-2 rounded-md border border-dashed p-2">
            <p className="text-xs text-muted-foreground">{chips.length ? c.cutThisHelp : c.noWordsHere}</p>
            <div className="flex flex-wrap gap-1.5">
              {chips.map((w) => {
                const on = picked.has(w.i)
                return (
                  <button
                    key={w.i}
                    type="button"
                    onClick={() => setPicked((s) => { const n = new Set(s); if (on) n.delete(w.i); else n.add(w.i); return n })}
                    className={cn('rounded-full border px-2.5 py-1 text-sm', on ? 'border-bad bg-bad/15 text-bad line-through' : 'hover:bg-accent')}
                  >
                    {w.w}
                  </button>
                )
              })}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="destructive" disabled={!picked.size} onClick={addCut}>
                <Scissors /> {c.cutN(picked.size)}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setChips(null)}>{c.close}</Button>
            </div>
          </div>
        ) : (
          <Button variant="outline" size="sm" className="justify-self-start" disabled={busy} onClick={openChips}>
            <Scissors /> {c.cutThis}
          </Button>
        )}
        {busy && <p className="text-xs text-muted-foreground">{c.busy}</p>}
        {judgeable.length > 0 && !busy && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
            <span>{c.judgedN(nJudged, judgeable.length)}</span>
            {d.parts.some((p) => p.by !== 'human' && !verdictOf(p)) && (
              <Button size="sm" variant="ghost" onClick={restRight}><Check /> {c.restRight}</Button>
            )}
          </div>
        )}
        {dirty && !busy && (
          <div className="grid gap-2">
            {pending.length > 0 && <p className="text-xs text-muted-foreground">{c.pendingN(pending.length)}</p>}
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <Button disabled={save.isPending} onClick={() => save.mutate(d)}>
                {save.isPending && <Loader2 className="animate-spin" />}
                {pending.length ? (next ? c.saveNext : c.saveRender) : c.saveVerdicts}
              </Button>
              <Button variant="ghost" disabled={save.isPending} onClick={() => { setPending([]); setJudged(new Map()) }}>{c.discard}</Button>
            </div>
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
