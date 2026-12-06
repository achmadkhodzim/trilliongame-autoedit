import { ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { Slider } from '@/components/ui/slider'
import { fmtNumber, useT } from '@/lib/i18n'
import { dragEdge, pauseEdges, snap, toFrame, toOut, type Range, type TimelineData, type TLWord } from '@/lib/timeline'
import { cn } from '@/lib/utils'
import { fmtT, inKeep } from './fmt'
import { IconButton } from './IconButton'

const MAX_PPS = 400 // px per source second at full zoom (a frame is ~13 px at 30 fps)
const START_PPS = 100
const SNAP_PX = 8
const LABEL_PX = 72
const WORD_LABEL_PX = 18
const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120]

// cut footage: an outlined, lightly hatched gap rather than a grey block
const CUT =
  'border border-dashed border-muted-foreground/35 bg-[repeating-linear-gradient(135deg,rgb(255_255_255/0.07)_0_3px,transparent_3px_7px)]'

export type Sel = { a: number; b: number } | null

interface Props {
  data: TimelineData
  keep: Range[]
  words: TLWord[] // kept state from `keep`
  time: number
  playing: boolean
  sel: Sel
  editable: boolean
  outOffset: number // the hook plays first: finished-video time starts after it
  hookSrc: Range | null
  onSeek: (t: number) => void
  onPause: () => void // an edge drag pauses playback: the preview shows the edge frame
  onSelect: (sel: Sel) => void
  onEdit: (keep: Range[]) => void
  onEditWord: () => void // double-click: fix the selected word's caption
  range: Range | null // a stretch of the take marked by dragging on the clip track
  onRange: (r: Range | null) => void
  splitMark?: number | null // the first split at the playhead, waiting for the second
  toolbar?: ReactNode // the editor's controls, at the start of the zoom row
  end?: ReactNode // after the legend, at the end of the zoom row
}

/** Lanes on the source take's time axis: finished-video time labels, clips (kept solid, cut
 * faded, kept edges draggable, drag to mark a range), loudness, words (click / shift-click /
 * drag to select) and the playhead. Horizontally zoomable and scrollable. */
export function TimelineTrack({ data, keep, words, time, playing, sel, editable, outOffset, hookSrc, onSeek, onPause, onSelect, onEdit, onEditWord, range, onRange, splitMark = null, toolbar, end }: Props) {
  const tl = useT().timeline
  const { duration, fps } = data
  const scroller = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const fit = width > 0 ? width / duration : 1
  const maxPps = Math.max(MAX_PPS, fit)
  // zoom slider 0..100, logarithmic between "whole take fits" and MAX_PPS
  const [zoom, setZoom] = useState<number | null>(null)
  const zoomFor = (pps: number) => (maxPps > fit ? (100 * Math.log(pps / fit)) / Math.log(maxPps / fit) : 0)
  const z = zoom ?? Math.min(100, Math.max(0, zoomFor(START_PPS)))
  const pps = width > 0 ? fit * (maxPps / fit) ** (z / 100) : START_PPS
  const W = Math.max(1, duration * pps)

  // keep the view's centre in place when zooming
  const centre = useRef<number | null>(null)
  const setZoomKeepCentre = (v: number) => {
    const el = scroller.current
    if (el) centre.current = (el.scrollLeft + el.clientWidth / 2) / pps
    setZoom(v)
  }
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || centre.current == null) return
    el.scrollLeft = centre.current * pps - el.clientWidth / 2
    centre.current = null
  }, [pps])

  const tAt = (clientX: number) => {
    const r = inner.current?.getBoundingClientRect()
    return r ? Math.min(Math.max((clientX - r.left) / pps, 0), duration) : 0
  }

  // ---- edge drag ----
  // The kept piece being dragged can move, merge into its neighbour or vanish while dragging, so
  // the pointer is captured on the stable track element and followed with window listeners.
  const [draft, setDraftState] = useState<{ keep: Range[]; t: number } | null>(null)
  const draftRef = useRef<{ keep: Range[]; t: number } | null>(null)
  const setDraft = (d: { keep: Range[]; t: number } | null) => {
    draftRef.current = d
    setDraftState(d)
  }
  const drag = useRef<{ piece: number; side: 'start' | 'end'; base: Range[]; stop: () => void } | null>(null)
  // the playhead stays where it was while an edge is dragged; the preview shows the edge frame
  // and goes back to this time when the drag ends
  const [heldT, setHeldT] = useState<number | null>(null)

  // follow the playhead while playing (not while an edge drag holds it)
  useEffect(() => {
    const el = scroller.current
    if (!el || !playing || heldT != null) return
    const x = time * pps
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 24) el.scrollLeft = x - 24
  }, [time, playing, pps, heldT])
  const targets = useMemo(
    () => [...words.flatMap((w) => [w.s, w.e]), ...pauseEdges(data.levels, data.hop)],
    [words, data.levels, data.hop],
  )
  const shown = draft?.keep ?? keep
  const cuts = useMemo(() => {
    const out: Range[] = []
    let at = 0
    for (const [s, e] of shown) {
      if (s > at) out.push([at, s])
      at = e
    }
    if (at < duration) out.push([at, duration])
    return out
  }, [shown, duration])
  const dragMove = (e: globalThis.PointerEvent) => {
    const d = drag.current
    if (!d) return
    let t = tAt(e.clientX)
    if (!e.altKey) t = snap(t, targets, SNAP_PX / pps)
    t = Math.min(Math.max(toFrame(t, fps), 0), duration)
    setDraft({ keep: dragEdge(d.base, d.piece, d.side, t, duration), t })
    onSeek(d.side === 'start' ? t : Math.max(0, t - 1 / fps)) // show the first / last kept frame
  }
  const dragEnd = (commit: boolean) => {
    const d = drag.current
    if (!d) return
    d.stop()
    drag.current = null
    const df = draftRef.current
    setDraft(null)
    if (commit && df) onEdit(df.keep)
    if (heldT != null) onSeek(heldT)
    setHeldT(null)
  }
  // window listeners call the latest closures (pps, targets, keep... change while dragging)
  const live = useRef({ move: dragMove, end: dragEnd })
  useLayoutEffect(() => {
    live.current = { move: dragMove, end: dragEnd }
  })
  useEffect(() => () => drag.current?.stop(), [])
  const edgeDown = (e: RPointerEvent, piece: number, side: 'start' | 'end') => {
    if (!editable || e.button !== 0 || drag.current) return
    e.stopPropagation()
    e.preventDefault()
    const el = inner.current
    const id = e.pointerId
    const mine = (f: (ev: globalThis.PointerEvent) => void) => (ev: globalThis.PointerEvent) => {
      if (ev.pointerId === id) f(ev)
    }
    const move = mine((ev) => live.current.move(ev))
    const up = mine(() => live.current.end(true))
    const cancel = mine(() => live.current.end(false))
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    el?.addEventListener('lostpointercapture', cancel)
    try {
      el?.setPointerCapture(id)
    } catch {
      /* not an active pointer (synthetic event): the window listeners still follow it */
    }
    if (playing) onPause()
    setHeldT(time)
    drag.current = {
      piece,
      side,
      base: keep,
      stop: () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', cancel)
        el?.removeEventListener('lostpointercapture', cancel)
      },
    }
  }

  // ---- marking a range on the clip track: a click picks the whole part under it (kept or
  // cut), a drag marks any stretch. The playhead moves only from the time row. ----
  const marking = useRef<{ t0: number; x0: number; moved: boolean } | null>(null)
  const [rangeDraft, setRangeDraft] = useState<Range | null>(null)
  const markAt = (e: RPointerEvent) => {
    let t = tAt(e.clientX)
    if (!e.altKey) t = snap(t, [...targets, ...keep.flat()], SNAP_PX / pps)
    return Math.min(Math.max(toFrame(t, fps), 0), duration)
  }
  const markDown = (e: RPointerEvent) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    marking.current = { t0: markAt(e), x0: e.clientX, moved: false }
  }
  const markMove = (e: RPointerEvent) => {
    const m = marking.current
    if (!m) return
    if (!m.moved && Math.abs(e.clientX - m.x0) < 4) return
    m.moved = true
    const t = markAt(e)
    setRangeDraft([Math.min(m.t0, t), Math.max(m.t0, t)])
  }
  const markUp = (e: RPointerEvent) => {
    const m = marking.current
    marking.current = null
    const r = rangeDraft
    setRangeDraft(null)
    if (!m) return
    if (!editable) {
      onSeek(tAt(e.clientX)) // view-only: nothing to pick
    } else if (!m.moved) {
      const t = tAt(e.clientX)
      onRange(shown.find(([a, b]) => a <= t && t < b) ?? cuts.find(([a, b]) => a <= t && t < b) ?? null)
    } else if (r && r[1] - r[0] >= 1 / fps) {
      onRange(r)
    }
  }
  const markCancel = () => {
    marking.current = null
    setRangeDraft(null)
  }
  const shownRange = rangeDraft ?? range

  // ---- seeking by click / scrub on the time row ----
  const scrubbing = useRef(false)
  const scrubDown = (e: RPointerEvent) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    scrubbing.current = true
    onSeek(tAt(e.clientX))
  }
  const scrubMove = (e: RPointerEvent) => {
    if (scrubbing.current) onSeek(tAt(e.clientX))
  }
  const scrubUp = () => {
    scrubbing.current = false
  }

  // ---- word selection ----
  const anchor = useRef<number | null>(null)
  const selecting = useRef(false)
  const wordAt = (t: number, tolSec: number): number | null => {
    let best: number | null = null
    let bd = Infinity
    for (const w of words) {
      const d = t < w.s ? w.s - t : t > w.e ? t - w.e : 0
      if (d < bd) {
        bd = d
        best = w.i
      }
      if (w.s > t + tolSec) break
    }
    return bd <= tolSec ? best : null
  }
  const idx = (i: number) => words.findIndex((w) => w.i === i)
  const wordDown = (e: RPointerEvent) => {
    if (e.button !== 0) return
    const t = tAt(e.clientX)
    const i = wordAt(t, 4 / pps)
    if (i == null || !editable) {
      onSelect(null) // a click next to the words only clears the selection
      return
    }
    const k = idx(i)
    e.currentTarget.setPointerCapture(e.pointerId)
    selecting.current = true
    if (e.shiftKey && anchor.current != null) {
      onSelect({ a: Math.min(anchor.current, k), b: Math.max(anchor.current, k) })
    } else {
      anchor.current = k
      onSelect({ a: k, b: k })
    }
  }
  const wordMove = (e: RPointerEvent) => {
    if (!selecting.current || anchor.current == null) return
    const i = wordAt(tAt(e.clientX), Infinity)
    if (i == null) return
    const k = idx(i)
    onSelect({ a: Math.min(anchor.current, k), b: Math.max(anchor.current, k) })
  }
  const wordUp = () => {
    selecting.current = false
  }

  // ---- lanes ----

  const axis = useMemo(() => {
    const step = STEPS.find((s) => s * pps >= LABEL_PX) ?? 300
    const dec = step < 1 ? 1 : 0
    const ticks: { x: number; label: string }[] = []
    let o = 0
    for (const [s, e] of shown) {
      for (let k = Math.ceil((o + outOffset) / step) * step; k <= o + outOffset + (e - s) + 1e-9; k += step) {
        ticks.push({ x: (s + k - o - outOffset) * pps, label: fmtT(k, dec) })
      }
      o += e - s
    }
    return ticks
  }, [shown, pps, outOffset])

  const levelPath = useMemo(() => {
    const L = data.levels
    if (!L.length) return ''
    const y = (db: number) => (1 - Math.min(Math.max((db + 60) / 60, 0), 1)).toFixed(3)
    let p = 'M0 1'
    for (let k = 0; k < L.length; k++) p += `L${(k * data.hop).toFixed(3)} ${y(L[k])}H${((k + 1) * data.hop).toFixed(3)}`
    return `${p}L${(L.length * data.hop).toFixed(3)} 1Z`
  }, [data.levels, data.hop])

  const wordEls = useMemo(
    () =>
      words.map((w, k) => {
        const selected = !!sel && k >= sel.a && k <= sel.b
        const px = Math.max((w.e - w.s) * pps, 3)
        // the label may run on into the pause after the word, up to the next word
        const room = ((words[k + 1]?.s ?? duration) - w.s) * pps - 3
        // too little room to read at this zoom: a small mark instead of a clipped word
        const label = room >= WORD_LABEL_PX
        return (
          <span
            key={w.i}
            title={`${tl.wordTip(w.w, fmtT(w.s))}${w.kept ? '' : tl.wordCut}${w.edited ? tl.wordFixed : ''}`}
            style={{ left: w.s * pps, width: px }}
            className={cn(
              'absolute top-1.5 bottom-1.5 rounded-sm',
              !label && 'top-3.5 bottom-3.5 rounded-full',
              !label && (w.kept ? 'bg-foreground/40' : 'bg-muted-foreground/30'),
              selected && 'bg-primary/20 ring-1 ring-primary',
              selected && !label && 'bg-primary',
            )}
          >
            {label && (
              <span
                style={{ width: Math.max(room, px) }}
                className={cn(
                  'absolute inset-y-0 left-0 overflow-hidden px-0.5 text-xs leading-5 text-ellipsis whitespace-nowrap',
                  w.kept || selected ? 'text-foreground' : 'text-muted-foreground',
                  !w.kept && 'line-through decoration-bad/80',
                  // a fixed caption: dotted underline, yellow until saved
                  w.kept && w.edited && 'underline decoration-dotted decoration-2 underline-offset-[3px]',
                  w.kept && (w.edited === 'new' ? 'decoration-primary' : w.edited === 'saved' && 'decoration-clip-edge'),
                )}
              >
                {w.w}
              </span>
            )}
          </span>
        )
      }),
    [words, sel, pps, duration, tl],
  )

  const x = (t: number) => t * pps
  const playheadT = heldT ?? time
  const inCut = !inKeep(keep, playheadT)
  const lane = 'relative border-b border-border/60'
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {toolbar && <div className="flex flex-wrap items-center gap-1">{toolbar}</div>}
        <div className="ml-auto flex items-center gap-2 text-muted-foreground">
          <IconButton label={tl.zoomOut} tip={tl.zoomOut} offTip={tl.zoomedOutAll} disabled={z <= 0} onClick={() => setZoomKeepCentre(Math.max(0, z - 10))}>
            <ZoomOut />
          </IconButton>
          <Slider value={[z]} min={0} max={100} step={1} onValueChange={(v) => setZoomKeepCentre(v[0])} className="w-28 sm:w-40" aria-label={tl.zoom} />
          <IconButton label={tl.zoomIn} tip={tl.zoomIn} offTip={tl.zoomedInAll} disabled={z >= 100} onClick={() => setZoomKeepCentre(Math.min(100, z + 10))}>
            <ZoomIn />
          </IconButton>
        </div>
        <span className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-4 rounded-sm bg-clip" /> {tl.kept}</span>
          <span className="flex items-center gap-1.5"><span className={cn('inline-block h-2.5 w-4 rounded-sm', CUT)} /> {tl.cutLegend}</span>
          {hookSrc && <span className="flex items-center gap-1.5"><span className="inline-block h-1 w-4 rounded-full bg-hook" /> {tl.hook}</span>}
        </span>
        {end}
      </div>
      <div ref={scroller} className="overflow-x-auto overflow-y-hidden rounded-md border bg-background select-none">
        <div ref={inner} className="relative" style={{ width: W }}>
          {/* time row: finished-video time; the only lane that moves the playhead */}
          <div
            title={tl.timeRowTip}
            className={cn(lane, 'h-6 cursor-ew-resize touch-none bg-muted/40 hover:bg-muted/70')}
            onPointerDown={scrubDown}
            onPointerMove={scrubMove}
            onPointerUp={scrubUp}
            onPointerCancel={scrubUp}
          >
            {hookSrc && (
              <div
                title={tl.hookPartTip}
                className="absolute top-0 h-1 rounded-b bg-hook"
                style={{ left: x(hookSrc[0]), width: x(hookSrc[1] - hookSrc[0]) }}
              />
            )}
            {axis.map((tk) => (
              <span key={tk.x} className="absolute top-0 h-full border-l border-border pl-1 text-[10px] leading-6 text-muted-foreground tabular-nums" style={{ left: tk.x }}>
                {tk.label}
              </span>
            ))}
          </div>
          {/* clips: click seeks, drag marks a range */}
          <div
            className={cn(lane, 'h-9 touch-none', editable ? 'cursor-crosshair' : 'cursor-pointer')}
            onPointerDown={markDown}
            onPointerMove={markMove}
            onPointerUp={markUp}
            onPointerCancel={markCancel}
          >
            {cuts.map(([s, e]) => (
              <div
                key={`c${s}`}
                className={cn('absolute top-2 bottom-2 rounded-sm', CUT)}
                style={{ left: x(s), width: x(e - s) }}
              />
            ))}
            {shown.map(([s, e], piece) => (
              <div
                key={piece}
                className="absolute top-1 bottom-1 rounded-sm border border-clip-edge/60 bg-clip shadow-[inset_0_1px_0_rgb(255_255_255/0.18)]"
                style={{ left: x(s), width: Math.max(x(e - s), 2) }}
              >
                {editable && (
                  <>
                    <div
                      role="slider"
                      aria-label={tl.edgeStart(piece + 1)}
                      aria-valuenow={s}
                      title={tl.edgeStartTip}
                      className="absolute -left-2 top-0 bottom-0 z-10 w-4 cursor-ew-resize touch-none before:absolute before:inset-y-1 before:left-2 before:w-1 before:rounded-full before:bg-white/85 hover:before:inset-y-0 hover:before:bg-white"
                      onPointerDown={(e) => edgeDown(e, piece, 'start')}
                    />
                    <div
                      role="slider"
                      aria-label={tl.edgeEnd(piece + 1)}
                      aria-valuenow={e}
                      title={tl.edgeEndTip}
                      className="absolute -right-2 top-0 bottom-0 z-10 w-4 cursor-ew-resize touch-none before:absolute before:inset-y-1 before:right-2 before:w-1 before:rounded-full before:bg-white/85 hover:before:inset-y-0 hover:before:bg-white"
                      onPointerDown={(ev) => edgeDown(ev, piece, 'end')}
                    />
                  </>
                )}
              </div>
            ))}
          </div>
          {/* loudness */}
          {data.has_audio && (
            <div
              className={cn(lane, 'h-9 touch-none', editable ? 'cursor-crosshair' : 'cursor-pointer')}
              onPointerDown={markDown}
              onPointerMove={markMove}
              onPointerUp={markUp}
              onPointerCancel={markCancel}
            >
              <svg className="absolute inset-0 size-full" viewBox={`0 0 ${duration} 1`} preserveAspectRatio="none" aria-hidden>
                <path d={levelPath} className="fill-clip-edge/70" />
              </svg>
              {/* cut parts: the loudness stays visible but quieter */}
              {cuts.map(([s, e]) => (
                <div key={`l${s}`} className="absolute inset-y-0 bg-background/70" style={{ left: x(s), width: x(e - s) }} />
              ))}
            </div>
          )}
          {/* words */}
          <div
            className={cn('relative h-8 touch-none', editable ? 'cursor-text' : 'cursor-pointer')}
            onPointerDown={wordDown}
            onPointerMove={wordMove}
            onPointerUp={wordUp}
            onPointerCancel={wordUp}
            onDoubleClick={editable ? onEditWord : undefined}
          >
            {/* a faint band under kept words ties them to the clips above */}
            {shown.map(([s, e]) => (
              <div key={`w${s}`} className="absolute inset-y-0 bg-clip/10" style={{ left: x(s), width: x(e - s) }} />
            ))}
            {wordEls}
          </div>
          {/* the marked range, over every lane */}
          {shownRange && (
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-10 border-x-2 border-primary bg-primary/15"
              style={{ left: x(shownRange[0]), width: Math.max(x(shownRange[1] - shownRange[0]), 2) }}
            >
              <span className="absolute -top-px left-1/2 -translate-x-1/2 rounded-b bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground tabular-nums">
                {tl.secs(fmtNumber(shownRange[1] - shownRange[0], { minimumFractionDigits: 1, maximumFractionDigits: 1 }))}
              </span>
            </div>
          )}
          {/* the first split, waiting for the second: a dashed line over every lane */}
          {splitMark != null && (
            <div
              data-split-mark
              className="pointer-events-none absolute top-0 bottom-0 z-10 -translate-x-1/2 border-l-2 border-dashed border-primary"
              style={{ left: x(splitMark) }}
            />
          )}
          {/* playhead: white over kept footage, coral while it is inside a cut part */}
          <div
            className={cn(
              'pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 -translate-x-1/2',
              'after:absolute after:top-0 after:left-1/2 after:size-2.5 after:-translate-x-1/2 after:rotate-45 after:-translate-y-1/2 after:rounded-[2px]',
              inCut ? 'bg-bad after:bg-bad' : 'bg-foreground after:bg-foreground',
            )}
            style={{ left: x(playheadT) }}
          />
          {draft && (
            <div className="pointer-events-none absolute top-6 z-30 -translate-x-1/2 rounded bg-popover px-1.5 py-0.5 text-[10px] text-popover-foreground shadow tabular-nums" style={{ left: x(draft.t) }}>
              {(() => {
                const o = toOut(draft.keep, draft.t)
                return o == null ? tl.takeAt(fmtT(draft.t, 2)) : fmtT(o + outOffset, 2)
              })()}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
