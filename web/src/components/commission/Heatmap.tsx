import { useMemo, useState } from 'react'
import { fmtDate, fmtNumber, useLang, useT } from '@/lib/i18n'
import type { HeatCell } from '@/lib/commission'
import { NoData } from './ChartCard'

/** Orders by day (rows) and hour (columns): one hue, more orders = stronger. */
export function Heatmap({ cells }: { cells: HeatCell[] }) {
  const t = useT().commission
  const lang = useLang()
  const [hover, setHover] = useState<HeatCell | null>(null)
  const { days, by, max } = useMemo(() => {
    const by = new Map(cells.map((c) => [`${c.day}|${c.hour}`, c.orders]))
    return { days: [...new Set(cells.map((c) => c.day))].sort(), by, max: Math.max(0, ...cells.map((c) => c.orders)) }
  }, [cells])
  const dayText = (d: string) => fmtDate(new Date(`${d}T00:00:00`), { day: 'numeric', month: 'short' }, lang)
  const read = (c: HeatCell) => `${dayText(c.day)} · ${t.charts.hourRange(String(c.hour).padStart(2, '0'))} · ${t.charts.tipOrders(c.orders)}`
  if (!days.length || max === 0) return <NoData text={t.states.emptyChart} className="min-h-24" />
  return (
    <div className="grid gap-1.5" role="group" aria-label={t.charts.heatmap}>
      <p className="flex items-baseline gap-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{t.charts.heatmap}</span>
        <span className="min-h-4 font-mono tabular-nums">{hover ? read(hover) : t.charts.heatmapHint}</span>
      </p>
      <div className="grid gap-[2px]" style={{ gridTemplateColumns: 'auto repeat(24, minmax(0, 1fr))' }}>
        {days.map((d, r) => (
          <div key={d} className="contents">
            <span className="pr-1.5 text-right text-[10px] leading-4 text-muted-foreground">{r % Math.ceil(days.length / 8) === 0 ? dayText(d) : ''}</span>
            {Array.from({ length: 24 }, (_, h) => {
              const orders = by.get(`${d}|${h}`) ?? 0
              const cell = { day: d, hour: h, orders }
              return (
                <button
                  key={h}
                  type="button"
                  aria-label={read(cell)}
                  onMouseEnter={() => setHover(cell)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(cell)}
                  onBlur={() => setHover(null)}
                  className="h-4 rounded-[3px] outline-offset-1 hover:outline hover:outline-1 hover:outline-foreground/60"
                  style={{ background: orders ? `color-mix(in oklab, var(--chart-tiktok) ${Math.round(18 + (orders / max) * 82)}%, transparent)` : 'var(--muted)' }}
                />
              )
            })}
          </div>
        ))}
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} aria-hidden className="flex justify-center text-[10px] leading-4 text-muted-foreground">
            {[0, 6, 12, 18, 23].includes(h) && <span className="whitespace-nowrap">{h}</span>}
          </span>
        ))}
      </div>
      <div className="flex items-center gap-1.5 pl-[calc(2rem)] text-[10px] text-muted-foreground">
        <span>0</span>
        <span className="h-2 w-24 rounded-full" style={{ background: 'linear-gradient(90deg, color-mix(in oklab, var(--chart-tiktok) 18%, transparent), var(--chart-tiktok))' }} />
        <span className="tabular-nums">{fmtNumber(max)}</span>
      </div>
    </div>
  )
}
