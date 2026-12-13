import { useEffect, useRef, useState } from 'react'
import { axisLabelSet, rateNumber, ratePct, rpShort, type PctFilter, type PctGroup } from '@/lib/commission'
import { useLang, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { NoData, Tip } from './ChartCard'

const H = 180

/** Sales next to commission for each commission rate, both in Rp on one axis. Tap a pair to filter that %. */
export function PctBars({ groups, selected, onPick }: { groups: PctGroup[]; selected?: PctFilter; onPick?: (pct: number) => void }) {
  const t = useT().commission
  const lang = useLang()
  const [hover, setHover] = useState<number | null>(null)
  const [width, setWidth] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [groups.length])
  const rows = [...groups].sort((a, b) => a.pct - b.pct)
  const labelled = axisLabelSet(rows, width || undefined)
  const max = Math.max(0, ...rows.map((g) => Math.max(g.sales, g.commission)))
  if (!rows.length || max === 0) return <NoData text={t.states.emptyChart} />
  const describe = (g: PctGroup) => `${t.charts.tipSales(rpShort(g.sales, lang))} · ${t.charts.tipCommission(rpShort(g.commission, lang))} · ${t.charts.pctTipCount(g.items, g.stores)}`
  const h = hover == null ? null : rows[hover]
  const on = (g: PctGroup) => !!selected && selected.min === g.pct && selected.max === g.pct && selected.lt == null
  return (
    <div ref={box} className="grid min-w-0 grid-cols-1 gap-1" role="group" aria-label={t.charts.pctTitle}>
      <div className="relative mt-3" style={{ height: H }}>
        <div className="absolute inset-x-0 top-0 border-t border-border" />
        <div className="absolute inset-x-0 top-1/2 border-t border-border/50" />
        <span className="absolute -top-2 left-0 bg-card pr-1 text-[11px] tabular-nums text-muted-foreground">{rpShort(max, lang)}</span>
        <div className="absolute inset-x-0 bottom-0 border-t border-border" />
        <div className="absolute inset-0 flex items-end gap-[2px]">
          {rows.map((g, i) => (
            <button
              key={g.pct}
              type="button"
              aria-label={`${t.charts.pctTip(ratePct(g.pct, lang))}: ${describe(g)}`}
              aria-pressed={on(g)}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              onClick={onPick ? () => onPick(g.pct) : undefined}
              className={cn('flex h-full min-w-0 flex-1 items-end justify-center gap-[2px] rounded-sm', (hover === i || on(g)) && 'bg-accent/40', on(g) && 'ring-1 ring-primary/60', onPick && 'cursor-pointer')}
            >
              {[{ v: g.sales, c: 'var(--chart-sales)' }, { v: g.commission, c: 'var(--chart-shopee)' }].map((b) => (
                <span key={b.c} className="w-2/5 max-w-3 rounded-t-[4px]" style={{ height: b.v > 0 ? Math.max(2, (b.v / max) * H) : 0, background: b.c }} />
              ))}
            </button>
          ))}
        </div>
        {h && hover != null && (
          <Tip i={hover} n={rows.length}>
            <p className="font-medium">{t.charts.pctTip(ratePct(h.pct, lang))}</p>
            <p className="text-muted-foreground">{t.charts.tipSales(rpShort(h.sales, lang))}</p>
            <p className="text-muted-foreground">{t.charts.tipCommission(rpShort(h.commission, lang))}</p>
            <p className="text-muted-foreground">{t.charts.pctTipCount(h.items, h.stores)}</p>
          </Tip>
        )}
      </div>
      <div className="flex h-4 gap-[2px] text-[11px] text-muted-foreground">
        {rows.map((g, i) => (
          <span key={g.pct} className="relative min-w-0 flex-1">
            {labelled.has(i) && <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{rateNumber(g.pct, lang)}</span>}
          </span>
        ))}
      </div>
      <div className="flex gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[3px]" style={{ background: 'var(--chart-sales)' }} />{t.charts.metricSales}</span>
        <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[3px]" style={{ background: 'var(--chart-shopee)' }} />{t.charts.metricCommission}</span>
      </div>
    </div>
  )
}
