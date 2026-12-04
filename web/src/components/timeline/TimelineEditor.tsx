import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Loader2, Pause, Play, Redo2, RotateCcw, Scissors, Undo2, Undo, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api, type Job } from '@/lib/api'
import {
  cutWords,
  History,
  normalize,
  outDuration,
  restoreWords,
  sameKeep,
  toOut,
  type Range,
  type TimelineData,
} from '@/lib/timeline'
import { cn } from '@/lib/utils'
import { EPS, fmtT } from './fmt'
import { TimelineTrack, type Sel } from './TimelineTrack'
import { usePreviewPlayer } from './usePreviewPlayer'

type Saved = { changed: boolean; job: Job }

/** Redo tab > Fix on the timeline: the whole take with kept and cut parts, edited by words and
 * by dragging clip edges, played instantly from the preview copy. Save renders exactly that. */
export function TimelineEditor({ job, onDirtyChange }: { job: Job; onDirtyChange: (dirty: boolean) => void }) {
  const qc = useQueryClient()
  const key = useMemo(() => ['timeline-data', job.id], [job.id])
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.get<TimelineData>(`/api/jobs/${job.id}/timeline-data`),
    retry: false,
    refetchOnWindowFocus: false,
    // the preview copy is being made: ask again until it is there
    refetchInterval: (qq) => (qq.state.data?.preview.state === 'making' ? 1500 : false),
  })
  const data = q.data

  // make the preview copy on first open (or again after a failure), once per opening
  const kicked = useRef(false)
  const makePreview = useMutation({
    mutationFn: () => api.post<TimelineData['preview']>(`/api/jobs/${job.id}/preview`),
    onSuccess: (st) => qc.setQueryData<TimelineData>(key, (old) => (old ? { ...old, preview: st } : old)),
    onError: (e) => toast.error((e as Error).message),
  })
  const pState = data?.preview.state
  useEffect(() => {
    if (kicked.current || (pState !== 'none' && pState !== 'failed')) return
    kicked.current = true
    makePreview.mutate()
  }, [pState, makePreview])

  // a run finished (e.g. after a save): load the new cut
  const jobActive = job.status === 'queued' || job.status === 'running'
  const wasActive = useRef(jobActive)
  useEffect(() => {
    if (wasActive.current && !jobActive) qc.invalidateQueries({ queryKey: key })
    wasActive.current = jobActive
  }, [jobActive, qc, key])

  // ---- edit state: the kept list (with undo history) and the hook switch ----
  const hist = useRef<History | null>(null)
  const base = useRef<{ keep: Range[]; hookOff: boolean } | null>(null)
  const [keep, setKeepState] = useState<Range[]>([])
  const [can, setCan] = useState({ undo: false, redo: false })
  const setKeep = (k: Range[]) => {
    setKeepState(k)
    setCan({ undo: !!hist.current?.canUndo(), redo: !!hist.current?.canRedo() })
  }
  const [hookOff, setHookOff] = useState(false)
  const [sel, setSel] = useState<Sel>(null)
  useEffect(() => {
    if (!data) return
    const b = base.current
    if (b && sameKeep(data.keep, b.keep) && data.hook_off === b.hookOff) return
    // first load, or the saved cut changed: follow it unless there are other unsaved edits
    const h = hist.current
    const cur = h?.current()
    if (!h || !b || !cur || sameKeep(cur, b.keep) || sameKeep(cur, data.keep)) {
      hist.current = new History(data.keep)
      setKeep(data.keep)
      setSel(null)
    }
    setHookOff((v) => (!b || v === b.hookOff ? data.hook_off : v))
    base.current = { keep: data.keep, hookOff: data.hook_off }
  }, [data])

  const duration = data?.duration ?? 0
  const player = usePreviewPlayer(keep, duration)
  const editable = !!data && !data.source_missing && data.preview.state !== 'no_source'
  const dirty = !!data && (!sameKeep(keep, data.keep) || hookOff !== data.hook_off)
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])

  const words = useMemo(
    () =>
      (data?.words || []).map((w) => {
        const m = (w.s + w.e) / 2
        return { ...w, kept: keep.some(([a, b]) => a <= m && m < b) }
      }),
    [data?.words, keep],
  )

  const apply = useCallback(
    (k: Range[]) => {
      const h = hist.current
      if (!h || !editable) return
      const n = normalize(k, duration)
      if (sameKeep(n, h.current())) return
      h.push(n)
      setKeep(n)
    },
    [editable, duration],
  )
  const undo = useCallback(() => {
    const k = hist.current?.undo()
    if (k) setKeep(k)
  }, [])
  const redo = useCallback(() => {
    const k = hist.current?.redo()
    if (k) setKeep(k)
  }, [])

  const selWords = sel ? words.slice(sel.a, sel.b + 1) : []
  const canCut = editable && selWords.some((w) => w.kept)
  const canPutBack = editable && selWords.some((w) => !w.kept)
  const cut = useCallback(() => {
    if (!sel || !data) return
    apply(cutWords(keep, words, sel.a, sel.b, duration))
  }, [sel, data, keep, words, duration, apply])
  const putBack = useCallback(() => {
    if (!sel || !data) return
    apply(restoreWords(keep, words, sel.a, sel.b, duration))
  }, [sel, data, keep, words, duration, apply])

  // start on the edit's first frame, not on the leading cut part
  const placed = useRef(false)
  const noVideo = pState === 'no_source'
  useEffect(() => {
    if (placed.current || !(player.ready || noVideo) || !keep.length) return
    placed.current = true
    player.seek(keep[0][0])
  }, [player, keep, noVideo])

  // keys: Space play/pause, Delete cut, Ctrl+Z undo, Ctrl+Shift+Z / Ctrl+Y redo, Esc clear selection
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    keyHandler.current = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el?.closest('input, textarea, select, [contenteditable="true"]')) return
      const mod = e.ctrlKey || e.metaKey
      if (e.code === 'Space' && !mod) {
        if (!player.ready) return
        e.preventDefault()
        player.toggle()
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !mod) {
        if (!canCut) return
        e.preventDefault()
        cut()
      } else if (e.key === 'Escape') setSel(null)
    }
  })
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyHandler.current(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  // ---- saving ----
  const refresh = (r?: Saved) => {
    if (r) qc.setQueryData(['job', job.id], r.job)
    qc.invalidateQueries({ queryKey: key })
    qc.invalidateQueries({ queryKey: ['job', job.id] })
    qc.invalidateQueries({ queryKey: ['jobs'] })
    qc.invalidateQueries({ queryKey: ['job-fixes', job.id] })
  }
  const save = useMutation({
    mutationFn: () => api.post<Saved>(`/api/jobs/${job.id}/timeline`, { keep: normalize(keep, duration), hook_off: hookOff }),
    onSuccess: (r) => {
      if (!r.changed) toast('Nothing changed')
      else toast.success('Saved. Rendering your edit…')
      refresh(r)
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const reset = useMutation({
    mutationFn: () => api.del<Saved>(`/api/jobs/${job.id}/timeline`),
    onSuccess: (r) => {
      if (!r.changed) toast('Nothing changed')
      else toast.success('Back to the automatic cut. Rendering…')
      refresh(r)
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const removeFix = useMutation({
    mutationFn: (fid: string) => api.del(`/api/jobs/${job.id}/fixes/${fid}`),
    onSuccess: () => {
      toast.success('Change removed. Rendering again…')
      refresh()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const discard = () => {
    if (!data) return
    apply(data.keep)
    setHookOff(data.hook_off)
    setSel(null)
  }

  if (q.isLoading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading the timeline…
      </p>
    )
  }
  if (q.error || !data) {
    return (
      <div className="grid gap-2 text-sm">
        <p className="text-muted-foreground">{(q.error as Error | null)?.message || 'Could not load the timeline.'}</p>
        <Button size="sm" variant="outline" className="justify-self-start" onClick={() => q.refetch()}>
          Try again
        </Button>
      </div>
    )
  }

  const busy = data.busy || jobActive
  const pending = save.isPending || reset.isPending || removeFix.isPending
  const preview = data.preview
  // the POST that starts the preview failed: nothing is being made, offer to try again
  const postFailed = preview.state === 'none' && makePreview.isError
  // the hook and its flash play first (out_offset is where the take starts in the video)
  const outOffset = data.hook && !hookOff ? data.out_offset : 0
  const tOut = toOut(keep, player.time) ?? toOut(keep, player.time + EPS) ?? toOut(keep, player.time - EPS)
  const total = outDuration(keep) + outOffset
  const cw = currentWord(words, player.time)
  const timelineEdits = data.edits

  return (
    <div className="grid gap-4">
      {!editable && (
        <div className="flex items-start gap-2 rounded-md border border-bad/40 bg-bad/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-bad" />
          <div>
            <p className="font-medium text-bad">Original take not found</p>
            <p className="text-xs text-muted-foreground">The timeline is view-only: put the original video back in its folder to edit here.</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-4">
        {/* preview copy */}
        <div className="grid w-40 shrink-0 gap-1.5 @2xl/main:w-48">
          <div className="relative aspect-[9/16] w-full overflow-hidden rounded-lg border bg-black">
            {preview.state === 'ready' ? (
              <video
                ref={player.attach}
                src={`/api/jobs/${job.id}/preview`}
                playsInline
                preload="auto"
                onClick={player.toggle}
                className="size-full cursor-pointer object-contain"
              />
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-2 p-3 text-center text-xs text-muted-foreground">
                {preview.state === 'making' || (preview.state === 'none' && !postFailed) ? (
                  <>
                    <Loader2 className="size-5 animate-spin" /> Making a preview of the take…
                  </>
                ) : preview.state === 'failed' || postFailed ? (
                  <>
                    <span className="text-bad">
                      {postFailed
                        ? `Could not start the preview: ${(makePreview.error as Error).message}`
                        : `Preview failed${preview.error ? `: ${preview.error}` : ''}`}
                    </span>
                    <Button size="xs" variant="outline" disabled={makePreview.isPending} onClick={() => makePreview.mutate()}>
                      Try again
                    </Button>
                  </>
                ) : (
                  'No preview: original take not found'
                )}
              </div>
            )}
            {preview.state === 'ready' && tOut == null && (
              <span className="pointer-events-none absolute top-1.5 left-1.5 rounded bg-bad px-1.5 py-0.5 text-[11px] font-semibold text-[#2a0808]">Cut part</span>
            )}
          </div>
          <p className={cn('min-h-5 truncate text-center text-sm', cw && !cw.kept && 'text-muted-foreground line-through')} title={cw?.w}>
            {cw ? `“${cw.w}”` : ' '}
          </p>
        </div>

        {/* controls */}
        <div className="grid min-w-56 flex-1 content-start gap-3">
          <div className="flex items-center gap-2">
            <Button size="icon-sm" variant="secondary" disabled={!player.ready} onClick={player.toggle} aria-label={player.playing ? 'Pause' : 'Play'} title="Play / pause (Space)">
              {player.playing ? <Pause /> : <Play />}
            </Button>
            <span className="text-sm font-medium tabular-nums">
              {tOut != null ? fmtT(tOut + outOffset) : <span className="text-bad">Cut part, take {fmtT(player.time)}</span>}
              <span className="text-muted-foreground"> / {fmtT(total)}</span>
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!can.undo} onClick={undo} title="Undo (Ctrl+Z)">
              <Undo2 /> Undo
            </Button>
            <Button size="sm" variant="outline" disabled={!can.redo} onClick={redo} title="Redo (Ctrl+Shift+Z)">
              <Redo2 /> Redo
            </Button>
          </div>
          {editable && (
            <div className="grid gap-1.5">
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={!dirty || busy || pending}
                  onClick={() => save.mutate()}
                  // a half-transparent yellow on violet turns olive: show "not yet" as a plain grey button
                  className="disabled:bg-secondary disabled:text-muted-foreground disabled:opacity-100"
                >
                  {save.isPending && <Loader2 className="animate-spin" />}
                  Save & render
                </Button>
                <Button size="sm" variant="ghost" disabled={!dirty || pending} onClick={discard}>
                  Discard
                </Button>
              </div>
              {busy && <p className="text-xs text-run">Wait for the current run to finish</p>}
            </div>
          )}
          {editable && (
            <div className="grid gap-1.5 rounded-md border p-2 text-sm">
              {sel ? (
                <>
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    Selected: <span className="text-foreground">“{selWords.map((w) => w.w).join(' ')}”</span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="xs" variant="outline" disabled={!canCut} onClick={cut} title="Cut (Delete)">
                      <Scissors /> Cut
                    </Button>
                    <Button size="xs" variant="outline" disabled={!canPutBack} onClick={putBack}>
                      <Undo /> Put back
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setSel(null)}>
                      Clear
                    </Button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Click a word to select it, shift-click or drag for more, then Cut (Delete) or Put back. Drag the ends of a kept part to fine-tune; hold Alt
                  to move freely. Space plays the edit.
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* hook */}
      {(data.hook || data.hook_off) && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-hook/30 bg-hook/5 px-3 py-2 text-sm">
          <span className="text-xs font-semibold text-hook">Hook</span>
          {data.hook ? (
            <>
              <span className={cn('min-w-0 flex-1 truncate', hookOff && 'text-muted-foreground line-through')}>
                “{data.hook.text}” <span className="text-xs text-muted-foreground">(take {fmtT(data.hook.src[0])}–{fmtT(data.hook.src[1])}, plays first)</span>
              </span>
              {editable && (
                <Button size="xs" variant="outline" onClick={() => setHookOff((v) => !v)}>
                  {hookOff ? 'Keep hook' : 'Remove hook'}
                </Button>
              )}
            </>
          ) : (
            <span className="min-w-0 flex-1 text-muted-foreground">Removed. Take “Remove the hook” out of Your changes to bring it back.</span>
          )}
        </div>
      )}

      <TimelineTrack
        data={data}
        keep={keep}
        words={words}
        time={player.time}
        playing={player.playing}
        sel={sel}
        editable={editable}
        outOffset={outOffset}
        hookSrc={data.hook && !hookOff ? data.hook.src : null}
        onSeek={player.seek}
        onSelect={setSel}
        onEdit={apply}
      />

      {/* changes */}
      <div className="grid gap-1 border-t pt-3">
        <p className="text-xs font-medium text-muted-foreground">Your changes</p>
        {timelineEdits.map((f) => (
          <div key={f.id} className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate">{f.label}</span>
            <button
              type="button"
              title="Take this change out (re-renders)"
              aria-label={`Take out: ${f.label}`}
              disabled={busy || pending || !editable}
              onClick={() => removeFix.mutate(f.id)}
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ))}
        {dirty && <p className="text-sm text-primary">Unsaved changes</p>}
        {!timelineEdits.length && !dirty && <p className="text-sm text-muted-foreground">None yet.</p>}
        {editable && timelineEdits.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="justify-self-start text-bad"
            disabled={busy || pending}
            onClick={() => confirm('Remove all your timeline changes and render the automatic cut again?') && reset.mutate()}
          >
            {reset.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />} Reset to automatic cut
          </Button>
        )}
      </div>
    </div>
  )
}

/** The word being spoken at t (or the one just before, during a short gap). */
function currentWord<W extends { s: number; e: number }>(words: W[], t: number): W | null {
  let last: W | null = null
  for (const w of words) {
    if (w.s > t) break
    last = w
  }
  return last && t - last.e < 0.4 ? last : null
}
