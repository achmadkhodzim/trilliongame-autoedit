import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Play, RotateCcw, Scissors, Undo2, X } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api, type Job } from '@/lib/api'
import { applyPending, clipRange, runs, wordsNear, type CPWord, type CutPart, type CutParts, type Pending, type PreviewState } from '@/lib/cutParts'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** What the AI cut out of the take, with a quick put back, and "cut this" on the finished
 * video. Saving stores them as timeline hand edits and re-renders; `onSaved` moves on. */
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
  const [playing, setPlaying] = useState<string | null>(null)
  const [chips, setChips] = useState<CPWord[] | null>(null)
  const [picked, setPicked] = useState<Set<number>>(new Set())

  const save = useMutation({
    mutationFn: (keep: [number, number][]) => api.post<{ changed: boolean; job: Job }>(`/api/jobs/${id}/timeline`, { keep }),
    onSuccess: (r) => {
      if (!r.changed) {
        toast(c.nothingChanged)
        setPending([])
        return
      }
      qc.setQueryData(['job', id], r.job)
      qc.invalidateQueries({ queryKey: ['jobs'] })
      toast.success(c.saved)
      setPending([])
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
  const busy = d.busy || job.status === 'queued' || job.status === 'running'
  const restored = new Set(pending.flatMap((p) => (p.kind === 'restore' ? [p.part.id] : [])))
  const cuts = pending.flatMap((p, k) => (p.kind === 'cut' ? [{ k, words: p.words }] : []))
  const canPlay = preview.state !== 'no_source' && preview.state !== 'failed'

  const toggle = (p: CutPart) =>
    setPending((xs) => (restored.has(p.id) ? xs.filter((x) => !(x.kind === 'restore' && x.part.id === p.id)) : [...xs, { kind: 'restore', part: p }]))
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
            {d.parts.map((p) => {
              const back = restored.has(p.id)
              return (
                <li key={p.id} className={cn('grid gap-2 rounded-md border p-2', back && 'border-primary/40 bg-primary/5')}>
                  <div className="flex items-start gap-2">
                    {canPlay && (
                      <Button
                        variant="outline"
                        size="icon-sm"
                        className="shrink-0"
                        aria-label={c.play}
                        title={preview.state === 'ready' ? c.play : c.previewMaking}
                        disabled={preview.state !== 'ready'}
                        onClick={() => setPlaying(playing === p.id ? null : p.id)}
                      >
                        {preview.state === 'ready' ? playing === p.id ? <X /> : <Play /> : <Loader2 className="animate-spin" />}
                      </Button>
                    )}
                    <div className="min-w-0 flex-1 text-sm">
                      <p className={cn('break-words', !back && 'text-muted-foreground line-through decoration-muted-foreground/50')}>“{p.text}”</p>
                      <p className="text-xs text-muted-foreground">
                        {back ? c.willReturn : (c.kind[p.kind] ?? p.kind)}
                        {!back && p.sub ? ` · ${t.jobDetail.kind[p.sub] ?? p.sub}` : ''}
                        {!back && p.reason ? ` · ${p.reason}` : ''}
                      </p>
                    </div>
                    <Button variant={back ? 'ghost' : 'secondary'} size="sm" className="shrink-0" disabled={busy} onClick={() => toggle(p)}>
                      {back ? <><Undo2 /> {c.undo}</> : <><RotateCcw /> {c.putBack}</>}
                    </Button>
                  </div>
                  {playing === p.id && preview.state === 'ready' && (
                    <ClipPlayer src={`/api/jobs/${id}/preview?v=${Math.floor(job.updated)}`} range={clipRange(p, d.duration)} />
                  )}
                </li>
              )
            })}
          </ul>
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
        {pending.length > 0 && !busy && (
          <div className="grid gap-2 border-t pt-3">
            <p className="text-xs text-muted-foreground">{c.pendingN(pending.length)}</p>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <Button disabled={save.isPending} onClick={() => save.mutate(applyPending(d.keep, d.words, pending, d.duration))}>
                {save.isPending && <Loader2 className="animate-spin" />}
                {next ? c.saveNext : c.saveRender}
              </Button>
              <Button variant="ghost" disabled={save.isPending} onClick={() => setPending([])}>{c.discard}</Button>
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
