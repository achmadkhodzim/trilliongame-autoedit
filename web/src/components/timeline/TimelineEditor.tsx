import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, ArrowRight, Check, CircleHelp, CirclePlus, Loader2, Pause, PenLine, Play, Plus, Redo2, RotateCcw, Scissors, ScissorsLineDashed, Undo2, X } from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { api, type Job } from '@/lib/api'
import {
  cutRange,
  cutWords,
  History,
  keepTail,
  normalize,
  outDuration,
  rangeParts,
  restoreRange,
  restoreWords,
  sameKeep,
  sameWordAt,
  splitAt,
  playheadAction,
  toOut,
  type Range,
  type TimelineData,
  type TLWord,
} from '@/lib/timeline'
import { cn } from '@/lib/utils'
import { EPS, fmtT } from './fmt'
import { IconButton } from './IconButton'
import { TimelineTrack, type Sel } from './TimelineTrack'
import { usePreviewPlayer } from './usePreviewPlayer'

type Saved = { changed: boolean; job: Job }

const HOW_TO = [
  'Click a word to select it; shift-click or drag for more. Double-click fixes its caption.',
  'Click a part on the clip row to select it whole, or drag along it to mark any stretch.',
  'Drag the white ends of a clip to lengthen or shorten it (Alt: no snapping).',
  'Click the time row to move the playhead.',
  'To take out a part: Split at its start, move the playhead to its end, Split again, then Cut.',
]
const sm = 'size-3.5'
// the toolbar's icons with what they do: on a phone there is no hover, so no tooltips
const ICON_KEY: { icon: ReactNode; what: string }[] = [
  { icon: <Play className={sm} />, what: 'play / pause' },
  { icon: <><ArrowLeft className={sm} /><Scissors className={sm} /> <Scissors className={sm} /><ArrowRight className={sm} /></>, what: 'cut left / right of the playhead' },
  { icon: <><ArrowLeft className={sm} /><Plus className={sm} /> <Plus className={sm} /><ArrowRight className={sm} /></>, what: 'add left / right of the playhead' },
  { icon: <ScissorsLineDashed className={sm} />, what: 'split at the playhead; split again to mark the part between' },
  { icon: <Scissors className={sm} />, what: 'cut the selection' },
  { icon: <CirclePlus className={sm} />, what: 'put back the selection' },
  { icon: <PenLine className={sm} />, what: 'fix the caption' },
  { icon: <X className={sm} />, what: 'clear the selection' },
  { icon: <><Undo2 className={sm} /> <Redo2 className={sm} /></>, what: 'undo / redo' },
]
const KEYS: [string, string][] = [
  ['Space', 'play / pause'],
  ['Delete', 'cut the selection'],
  ['[  ]', 'cut or add left / right of the playhead'],
  ['S', 'split at the playhead; again to mark the part between'],
  ['Enter', 'fix the caption'],
  ['Ctrl+Z', 'undo'],
  ['Ctrl+Shift+Z / Ctrl+Y', 'redo'],
  ['Esc', 'clear'],
]
type Caps = Record<number, string> // word id -> caption text, only words changed since the last save
type EditState = { keep: Range[]; caps: Caps }

/** Fix on the timeline (its own page): the whole take with kept and cut parts, edited by words and
 * by dragging clip edges, played instantly from the preview copy. Save renders exactly that. */
export function TimelineEditor({
  job,
  header,
  onDirtyChange,
  onRendering,
}: {
  job: Job
  header: ReactNode
  onDirtyChange: (dirty: boolean) => void
  onRendering: () => void
}) {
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

  // ---- edit state: the kept list and caption words (with undo history), and the hook switch ----
  const hist = useRef<History<EditState> | null>(null)
  const base = useRef<{ keep: Range[]; hookOff: boolean; text: string } | null>(null)
  const [st, setStState] = useState<EditState>({ keep: [], caps: {} })
  const { keep, caps } = st
  const [can, setCan] = useState({ undo: false, redo: false })
  const setSt = (s: EditState) => {
    setStState(s)
    setCan({ undo: !!hist.current?.canUndo(), redo: !!hist.current?.canRedo() })
  }
  const [hookOff, setHookOff] = useState(false)
  const [sel, setSelState] = useState<Sel>(null)
  const [range, setRangeState] = useState<Range | null>(null)
  // the first Split at the playhead, waiting for the second (not saved)
  const [splitMark, setSplitMark] = useState<number | null>(null)
  const setSel = (v: Sel) => {
    setSelState(v)
    if (v) {
      setRangeState(null)
      setSplitMark(null)
    }
  }
  const setRange = (r: Range | null) => {
    setRangeState(r)
    if (r) {
      setSelState(null)
      setSplitMark(null)
    }
  }
  useEffect(() => {
    if (!data) return
    const text = data.words.map((w) => w.w).join('\u0001')
    const b = base.current
    if (b && sameKeep(data.keep, b.keep) && data.hook_off === b.hookOff && text === b.text) return
    // first load, or the saved edit changed: follow it unless there are other unsaved edits
    const h = hist.current
    const cur = h?.current()
    const noCaps = (c: Caps) => Object.keys(c).length === 0
    const capsSaved = (c: Caps) => Object.entries(c).every(([i, t]) => data.words.find((w) => w.i === +i)?.w === t)
    if (!h || !b || !cur || (sameKeep(cur.keep, b.keep) && noCaps(cur.caps)) || (sameKeep(cur.keep, data.keep) && capsSaved(cur.caps))) {
      const fresh = { keep: data.keep, caps: {} }
      hist.current = new History<EditState>(fresh)
      setSt(fresh)
      setSel(null)
    }
    setHookOff((v) => (!b || v === b.hookOff ? data.hook_off : v))
    base.current = { keep: data.keep, hookOff: data.hook_off, text }
  }, [data])

  const duration = data?.duration ?? 0
  const player = usePreviewPlayer(keep, duration)
  const editable = !!data && !data.source_missing && data.preview.state !== 'no_source'
  const capCount = Object.keys(caps).length
  const cutDirty = !!data && (!sameKeep(keep, data.keep) || hookOff !== data.hook_off)
  const dirty = cutDirty || capCount > 0
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])

  const words = useMemo(() => {
    // words with a saved caption fix from the timeline
    const saved = (data?.edits || []).filter((x) => x.kind === 'caption' && x.src)
    return (data?.words || []).map((w): TLWord => {
      const m = (w.s + w.e) / 2
      const t = caps[w.i]
      const edited = t != null ? 'new' : saved.some((x) => Math.abs(x.src![0] - w.s) < 0.03) ? 'saved' : undefined
      return { ...w, w: t ?? w.w, kept: keep.some(([a, b]) => a <= m && m < b), edited }
    })
  }, [data?.words, data?.edits, keep, caps])

  const push = useCallback(
    (next: EditState) => {
      const h = hist.current
      if (!h || !editable) return
      h.push(next)
      setSt(next)
    },
    [editable],
  )
  const apply = useCallback(
    (k: Range[]) => {
      const cur = hist.current?.current()
      const n = normalize(k, duration)
      if (!cur || sameKeep(n, cur.keep)) return
      push({ keep: n, caps: cur.caps })
    },
    [duration, push],
  )
  /** Set caption text by word id; text equal to the saved caption drops the pending edit. */
  const setCaptions = useCallback(
    (byWord: Record<number, string>) => {
      const cur = hist.current?.current()
      if (!cur || !data) return
      const next: Caps = { ...cur.caps }
      for (const [i, t] of Object.entries(byWord)) {
        if (data.words.find((w) => w.i === +i)?.w === t) delete next[+i]
        else next[+i] = t
      }
      if (JSON.stringify(next) === JSON.stringify(cur.caps)) return
      push({ keep: cur.keep, caps: next })
    },
    [data, push],
  )
  const undo = useCallback(() => {
    const s = hist.current?.undo()
    if (s) setSt(s)
  }, [])
  const redo = useCallback(() => {
    const s = hist.current?.redo()
    if (s) setSt(s)
  }, [])

  const selWords = sel ? words.slice(sel.a, sel.b + 1) : []
  const canCut = editable && selWords.some((w) => w.kept)
  const canPutBack = editable && selWords.some((w) => !w.kept)

  // ---- caption text of one word ----
  const one = sel && sel.a === sel.b ? sel.a : null
  const canEditText = editable && one != null && words[one]?.kept
  // both belong to the selection they were made for: a new selection hides them
  const selKey = sel ? `${sel.a}-${sel.b}` : ''
  const [draft, setDraft] = useState<{ key: string; text: string } | null>(null)
  const draftText = draft?.key === selKey ? draft.text : null
  const setDraftText = (text: string | null) => setDraft(text == null ? null : { key: selKey, text })
  const [moreSt, setMoreSt] = useState<{ key: string; from: string; to: string; at: number[] } | null>(null)
  const more = moreSt?.key === selKey ? moreSt : null
  const setMore = (m: { from: string; to: string; at: number[] } | null) => setMoreSt(m && { ...m, key: selKey })
  const startEdit = () => {
    if (canEditText && one != null) setDraftText(words[one].w)
  }
  const commitEdit = () => {
    const t = (draftText ?? '').split(/\s+/).filter(Boolean).join(' ')
    setDraftText(null)
    if (one == null || !t || t === words[one].w) return
    const at = sameWordAt(words, one).map((j) => words[j].i)
    setCaptions({ [words[one].i]: t })
    setMore(at.length ? { from: words[one].w, to: t, at } : null)
  }
  const fixAll = () => {
    if (!more) return
    setCaptions(Object.fromEntries(more.at.map((i) => [i, keepTail(words.find((w) => w.i === i)?.w ?? '', more.to)])))
    setMore(null)
  }
  // a short cut is a thin line when zoomed out: say what changed
  const said = (verb: string, next: Range[]) => {
    const d = Math.abs(outDuration(normalize(next, duration)) - outDuration(keep))
    const text = selWords.map((w) => w.w).join(' ')
    toast(`${verb} “${text.length > 40 ? `${text.slice(0, 40)}…` : text}”: ${d.toFixed(1)} s`, { duration: 2500 })
  }
  const cut = () => {
    if (!sel || !data) return
    const next = cutWords(keep, words, sel.a, sel.b, duration)
    said('Cut', next)
    apply(next)
  }
  // ---- a marked range of the take ----
  const rp = range ? rangeParts(keep, range) : null
  const sayRange = (verb: string, secs: number) => toast(`${verb} ${secs.toFixed(1)} s of the take`, { duration: 2500 })
  const cutMarked = () => {
    if (!range || !rp) return
    sayRange('Cut', rp.kept)
    apply(cutRange(keep, range, duration))
  }
  const putBackMarked = () => {
    if (!range || !rp) return
    sayRange('Put back', rp.cut)
    apply(restoreRange(keep, range, duration))
  }
  // ---- left / right of the playhead: in a kept part cut it, in a cut part put it back ----
  const atLeft = playheadAction(keep, player.time, 'left', duration)
  const atRight = playheadAction(keep, player.time, 'right', duration)
  const playheadSide = (side: 'left' | 'right') => {
    const { kind, range: r } = side === 'left' ? atLeft : atRight
    if (!editable || !r || !data) return
    if (kind === 'cut') {
      sayRange(`Cut ${side} of the playhead:`, r[1] - r[0])
      apply(cutRange(keep, r, duration))
      // after a right cut the playhead sits just past the kept part: show its last frame
      if (side === 'right') player.seek(Math.max(r[0] - 1 / data.fps, 0))
    } else {
      sayRange(`Put back ${side} of the playhead:`, r[1] - r[0])
      apply(restoreRange(keep, r, duration))
    }
  }
  // ---- split at the playhead: twice marks the part between the two splits ----
  const nextSplit = splitAt(splitMark, player.time)
  const split = () => {
    if (!editable || !data) return
    if (nextSplit.range) setRange(nextSplit.range)
    else if (splitMark == null) {
      setSelState(null)
      setRangeState(null)
      setSplitMark(nextSplit.mark)
    }
  }
  const putBack = () => {
    if (!sel || !data) return
    const next = restoreWords(keep, words, sel.a, sel.b, duration)
    said('Put back', next)
    apply(next)
  }

  // start on the edit's first frame, not on the leading cut part
  const placed = useRef(false)
  // true while the help is open, and through the Esc that closes it (that Esc keeps the selection)
  const helpOpen = useRef(false)
  const noVideo = pState === 'no_source'
  useEffect(() => {
    if (placed.current || !(player.ready || noVideo) || !keep.length) return
    placed.current = true
    player.seek(keep[0][0])
  }, [player, keep, noVideo])

  // keys: Space play/pause, Delete cut, [ / ] cut or add left / right of the playhead, S split, Enter fix the caption,
  // Ctrl+Z undo, Ctrl+Shift+Z / Ctrl+Y redo, Esc clear selection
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
        if (range && rp && rp.kept > 0) {
          e.preventDefault()
          cutMarked()
          return
        }
        if (!canCut) return
        e.preventDefault()
        cut()
      } else if ((e.key === '[' || e.key === ']') && !mod && !e.altKey) {
        e.preventDefault()
        playheadSide(e.key === '[' ? 'left' : 'right')
      } else if (e.key.toLowerCase() === 's' && !mod && !e.altKey) {
        e.preventDefault()
        split()
      } else if (e.key === 'Enter' && !mod && !el?.closest('button, a')) {
        if (!canEditText) return
        e.preventDefault()
        startEdit()
      } else if (e.key === 'Escape') {
        if (helpOpen.current) return // it closes the help: keep the selection
        setSel(null)
        setRange(null)
        setSplitMark(null)
      }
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
    mutationFn: () =>
      api.post<Saved>(`/api/jobs/${job.id}/timeline`, {
        keep: normalize(keep, duration),
        hook_off: hookOff,
        captions: Object.entries(caps).flatMap(([i, text]) => {
          const w = data?.words.find((x) => x.i === +i)
          return w ? [{ s: w.s, e: w.e, text }] : []
        }),
      }),
    onSuccess: (r) => {
      if (!r.changed) toast('Nothing changed')
      else toast.success(cutDirty ? 'Saved. Rendering your edit…' : 'Saved. Rendering the captions…')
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
  // reset and take-out re-render too: leave only when no other edit is unsaved (it would be lost)
  const leaveIfClean = (changed: boolean) => {
    if (changed && !dirty) onRendering()
  }
  const discard = () => {
    if (!data) return
    if (dirty && (capCount || !sameKeep(keep, data.keep))) push({ keep: data.keep, caps: {} })
    setHookOff(data.hook_off)
    setSel(null)
  }

  // ---- layout: top bar / banner / preview + panels / timeline (fills the window from lg up) ----
  const shell = (actions: ReactNode, body: ReactNode) => (
    <TooltipProvider>
      <div className="grid gap-4 lg:h-dvh lg:grid-rows-[auto_auto_minmax(0,1fr)_auto] lg:gap-0">
        <div className="sticky top-0 z-30 flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-background/95 px-4 py-3 backdrop-blur md:px-6 lg:static">
          {header}
          {/* the buttons wrap as one group under the title on narrow screens */}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div>
        </div>
        {body}
      </div>
    </TooltipProvider>
  )

  if (q.isLoading) {
    return shell(
      null,
      <p className="flex items-center gap-2 px-4 text-sm text-muted-foreground md:px-6 lg:py-4">
        <Loader2 className="size-4 animate-spin" /> Loading the timeline…
      </p>,
    )
  }
  if (q.error || !data) {
    return shell(
      null,
      <div className="grid content-start gap-2 px-4 text-sm md:px-6 lg:py-4">
        <p className="text-muted-foreground">{(q.error as Error | null)?.message || 'Could not load the timeline.'}</p>
        <Button size="sm" variant="outline" className="justify-self-start" onClick={() => q.refetch()}>
          Try again
        </Button>
      </div>,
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
  const showHook = !!(data.hook || data.hook_off)

  const actions = (
    <>
      {dirty && <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-primary">Unsaved changes</span>}
      {editable && busy && <span className="text-xs text-run">Wait for the current run to finish</span>}
      {editable && (
        <>
          <Button size="sm" variant="ghost" disabled={!dirty || pending} onClick={discard}>
            Discard
          </Button>
          <Button
            size="sm"
            disabled={!dirty || busy || pending}
            // leave once it is queued; a mutate-level callback is skipped if the page was already left
            onClick={() => save.mutate(undefined, { onSuccess: (r) => r.changed && onRendering() })}
            // a half-transparent yellow on violet turns olive: show "not yet" as a plain grey button
            className="disabled:bg-secondary disabled:text-muted-foreground disabled:opacity-100"
          >
            {save.isPending && <Loader2 className="animate-spin" />}
            Save & render
          </Button>
        </>
      )}
    </>
  )

  const divider = <span className="mx-1 h-5 w-px bg-border" aria-hidden />
  const sideTip = (side: 'left' | 'right', a: typeof atLeft) =>
    a.range
      ? a.kind === 'cut'
        ? `Cut ${side} of the playhead (${side === 'left' ? '[' : ']'})`
        : `Add ${side}: put back ${side === 'left' ? 'up to' : 'from'} the playhead (${side === 'left' ? '[' : ']'})`
      : `Nothing to ${a.kind === 'cut' ? 'cut' : 'add'} ${side} of the playhead`
  const sideIcon = (a: typeof atLeft) => (a.kind === 'cut' ? <Scissors className="size-3.5" /> : <Plus className="size-3.5" />)
  // what is selected (words) or marked (a range), and what can be done with it
  const selection = !editable ? null : sel && draftText != null ? (
    <form
      className="flex flex-wrap items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault()
        commitEdit()
      }}
    >
      <label htmlFor="tl-caption" className="px-1 text-xs text-muted-foreground">
        Caption for “{words[sel.a]?.w}”
      </label>
      <input
        id="tl-caption"
        autoFocus
        maxLength={40}
        value={draftText}
        onChange={(e) => setDraftText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            setDraftText(null)
          }
        }}
        className="h-7 w-40 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      />
      <IconButton type="submit" label="Fix" tip="Fix (Enter). Only the captions change, not the sound.">
        <Check />
      </IconButton>
      <IconButton label="Cancel" tip="Cancel (Esc)" onClick={() => setDraftText(null)}>
        <X />
      </IconButton>
    </form>
  ) : range && rp ? (
    <>
      <span className="px-1 text-xs text-muted-foreground tabular-nums">
        take {fmtT(range[0], 1)}–{fmtT(range[1], 1)} ({(range[1] - range[0]).toFixed(1)} s
        {rp.kept > 0 && rp.cut > 0 ? `: ${rp.kept.toFixed(1)} kept, ${rp.cut.toFixed(1)} cut` : rp.kept > 0 ? ', all kept' : ', all cut'})
      </span>
      <IconButton label="Cut the marked part" tip="Cut the marked part (Delete)" offTip="Nothing kept in the marked part" disabled={!(rp.kept > 0)} onClick={cutMarked}>
        <Scissors />
      </IconButton>
      <IconButton label="Put back the marked part" tip="Put back the marked part" offTip="Nothing cut in the marked part" disabled={!(rp.cut > 0)} onClick={putBackMarked}>
        <CirclePlus />
      </IconButton>
      <IconButton label="Clear" tip="Clear (Esc)" onClick={() => setRange(null)}>
        <X />
      </IconButton>
    </>
  ) : splitMark != null ? (
    <>
      <span className="px-1 text-xs text-muted-foreground tabular-nums">Split at take {fmtT(splitMark, 1)}: move the playhead and split again</span>
      <IconButton label="Clear" tip="Clear the split (Esc)" onClick={() => setSplitMark(null)}>
        <X />
      </IconButton>
    </>
  ) : sel ? (
    <>
      <span className="max-w-48 truncate px-1 text-xs" title={selWords.map((w) => w.w).join(' ')}>
        “{selWords.map((w) => w.w).join(' ')}”
      </span>
      <IconButton label="Cut" tip="Cut (Delete)" offTip="Already cut" disabled={!canCut} onClick={cut}>
        <Scissors />
      </IconButton>
      <IconButton label="Put back" tip="Put back" offTip="Nothing cut here to put back" disabled={!canPutBack} onClick={putBack}>
        <CirclePlus />
      </IconButton>
      {one != null && (
        <IconButton
          label="Fix text"
          tip={canEditText ? 'Fix the caption text (Enter or double-click)' : 'Put the word back first: cut words are not in the captions'}
          disabled={!canEditText}
          onClick={startEdit}
        >
          <PenLine />
        </IconButton>
      )}
      <IconButton label="Clear" tip="Clear (Esc)" onClick={() => setSel(null)}>
        <X />
      </IconButton>
      {more && (
        <>
          <span className="px-1 text-xs text-muted-foreground">
            “{more.from}” is in {more.at.length} more {more.at.length === 1 ? 'place' : 'places'}.
          </span>
          <Button size="xs" variant="secondary" onClick={fixAll}>
            Fix all {more.at.length}
          </Button>
        </>
      )}
    </>
  ) : null
  const toolbar = (
    <>
      <IconButton label={player.playing ? 'Pause' : 'Play'} tip={player.playing ? 'Pause (Space)' : 'Play (Space)'} offTip="The preview is not ready yet" disabled={!player.ready} onClick={player.toggle}>
        {player.playing ? <Pause /> : <Play />}
      </IconButton>
      <span className="px-1 text-sm font-medium whitespace-nowrap tabular-nums">
        {tOut != null ? fmtT(tOut + outOffset) : <span className="text-bad">Cut part, take {fmtT(player.time)}</span>}
        <span className="text-muted-foreground"> / {fmtT(total)}</span>
      </span>
      <span className={cn('max-w-32 truncate text-sm text-muted-foreground', cw && !cw.kept && 'line-through')} title={cw?.w}>
        {cw ? `“${cw.w}”` : ''}
      </span>
      {editable && (
        <>
          {divider}
          <IconButton label={`${atLeft.kind === 'cut' ? 'Cut' : 'Add'} left of the playhead`} tip={sideTip('left', atLeft)} disabled={!atLeft.range} onClick={() => playheadSide('left')}>
            <ArrowLeft className="size-3.5" />
            {sideIcon(atLeft)}
          </IconButton>
          <IconButton label={`${atRight.kind === 'cut' ? 'Cut' : 'Add'} right of the playhead`} tip={sideTip('right', atRight)} disabled={!atRight.range} onClick={() => playheadSide('right')}>
            {sideIcon(atRight)}
            <ArrowRight className="size-3.5" />
          </IconButton>
          <IconButton
            label="Split at the playhead"
            tip={splitMark == null ? 'Split at the playhead (S)' : 'Split again (S): marks the part between the two splits'}
            offTip="Move the playhead away from the split first"
            disabled={splitMark != null && !nextSplit.range}
            onClick={split}
          >
            <ScissorsLineDashed />
          </IconButton>
          {selection && (
            <>
              {divider}
              {selection}
            </>
          )}
          {divider}
          <IconButton label="Undo" tip="Undo (Ctrl+Z)" offTip="Nothing to undo" disabled={!can.undo} onClick={undo}>
            <Undo2 />
          </IconButton>
          <IconButton label="Redo" tip="Redo (Ctrl+Shift+Z)" offTip="Nothing to redo" disabled={!can.redo} onClick={redo}>
            <Redo2 />
          </IconButton>
        </>
      )}
    </>
  )

  const help = (
    <Popover
      onOpenChange={(open) => {
        if (open) helpOpen.current = true
        else setTimeout(() => (helpOpen.current = false), 0) // after this key event is handled
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="How to edit and shortcuts">
              <CircleHelp />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>How to edit and shortcuts</TooltipContent>
      </Tooltip>
      <PopoverContent className="grid w-80 gap-3 text-xs">
        <ul className="grid list-disc gap-1 pl-4">
          {HOW_TO.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1">
          {ICON_KEY.map(({ icon, what }) => (
            <Fragment key={what}>
              <dt className="flex items-center gap-0.5 whitespace-nowrap">{icon}</dt>
              <dd className="text-muted-foreground">{what}</dd>
            </Fragment>
          ))}
        </dl>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {KEYS.map(([k, what]) => (
            <Fragment key={k}>
              <dt className="font-mono font-medium whitespace-nowrap">{k}</dt>
              <dd className="text-muted-foreground">{what}</dd>
            </Fragment>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  )

  return shell(
    actions,
    <>
      {/* banner (always a grid row, empty when there is nothing to say) */}
      <div className={cn(!editable && 'px-4 md:px-6 lg:pt-3')}>
        {!editable && (
          <div className="flex items-start gap-2 rounded-md border border-bad/40 bg-bad/10 p-3 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-bad" />
            <div>
              <p className="font-medium text-bad">Original take not found</p>
              <p className="text-xs text-muted-foreground">The timeline is view-only: put the original video back in its folder to edit here.</p>
            </div>
          </div>
        )}
      </div>

      {/* preview + panels */}
      <div className="flex flex-col gap-4 px-4 md:px-6 lg:min-h-0 lg:flex-row lg:py-4">
        {/* preview copy: as tall as the row allows, 9:16 */}
        <div className="flex flex-col items-center gap-2 lg:grid lg:min-h-0 lg:min-w-0 lg:flex-1 lg:grid-rows-[minmax(0,1fr)] lg:items-stretch">
          <div className="relative aspect-[9/16] w-56 overflow-hidden rounded-lg border bg-black lg:h-full lg:w-auto lg:max-w-[40vw] lg:justify-self-center">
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
        </div>

        {/* panels: scroll inside when the window is short, the timeline stays in view */}
        <div className="grid min-w-0 content-start gap-3 lg:min-h-0 lg:w-80 lg:shrink-0 lg:overflow-y-auto">
          {/* hook */}
          {showHook && (
            <section className="grid content-start gap-1.5 rounded-lg border border-hook/30 bg-hook/5 p-3 text-sm">
              <span className="text-xs font-semibold text-hook">Hook (plays first)</span>
              {data.hook ? (
                <>
                  <span className={cn('line-clamp-2', hookOff && 'text-muted-foreground line-through')}>
                    “{data.hook.text}” <span className="text-xs text-muted-foreground">(take {fmtT(data.hook.src[0])}–{fmtT(data.hook.src[1])})</span>
                  </span>
                  {editable && (
                    <Button size="xs" variant="outline" className="justify-self-start" onClick={() => setHookOff((v) => !v)}>
                      {hookOff ? 'Keep hook' : 'Remove hook'}
                    </Button>
                  )}
                </>
              ) : (
                <span className="text-muted-foreground">Removed. Take “Remove the hook” out of Saved fixes to bring it back.</span>
              )}
            </section>
          )}

          {/* fixes kept from earlier Save & renders */}
          <section className="grid content-start gap-1 rounded-lg border bg-card p-3">
            <p className="text-xs font-medium text-muted-foreground">Saved fixes</p>
            {timelineEdits.map((f) => (
              <div key={f.id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{f.label}</span>
                <button
                  type="button"
                  title="Take this change out (re-renders)"
                  aria-label={`Take out: ${f.label}`}
                  disabled={busy || pending || !editable}
                  onClick={() => removeFix.mutate(f.id, { onSuccess: () => leaveIfClean(true) })}
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
            {!timelineEdits.length && <p className="text-sm text-muted-foreground">None yet. Fixes show here after Save &amp; render.</p>}
            {editable && timelineEdits.some((x) => x.kind !== 'caption') && (
              <Button
                size="sm"
                variant="ghost"
                className="justify-self-start text-bad"
                disabled={busy || pending}
                onClick={() => confirm('Remove your cut changes from the timeline and render the automatic cut again? Caption fixes stay.') && reset.mutate(undefined, { onSuccess: (r) => leaveIfClean(r.changed) })}
              >
                {reset.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />} Reset to automatic cut
              </Button>
            )}
          </section>

        </div>
      </div>

      {/* timeline, full width at the bottom */}
      <div className="border-t bg-card/40 px-4 pt-2 pb-3 md:px-6">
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
          onPause={player.pause}
          onSelect={setSel}
          range={range}
          splitMark={splitMark}
          onRange={setRange}
          onEdit={apply}
          onEditWord={startEdit}
          toolbar={toolbar}
          end={help}
        />
      </div>
    </>,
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
