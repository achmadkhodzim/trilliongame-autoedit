import { useMemo, useState } from 'react'
import { fmtDate, fmtNumber, useLang, useT } from '@/lib/i18n'
import { rpShort, type SeriesPoint } from '@/lib/commission'
import { cn } from '@/lib/utils'
import { NoData, Tip } from './ChartCard'

export type Metric = 'sales' | 'commission' | 'orders'
const COLOR: Record<Metric, string> = { sales: 'var(--chart-sales)', commission: 'var(--chart-shopee)', orders: 'var(--chart-tiktok)' }
const H = 180

/** The metric switch (Penjualan / Komisi / Pesanan). */
export function MetricSwitch({ value, onChange }: { value: Metric; onChange: (m: Metric) => void }) {
  const t = useT().commission.charts
  const items: [Metric, string][] = [['sales', t.metricSales], ['commission', t.metricCommission], ['orders', t.metricOrders]]
  return (
    <div role="group" className="inline-flex rounded-lg border p-0.5">
      {items.map(([m, label]) => (
        <button
          key={m}
          type="button"
          aria-pressed={value === m}
          onClick={() => onChange(m)}
          className={cn('rounded-md px-2.5 py-1 text-xs text-muted-foreground', value === m && 'bg-accent font-medium text-foreground')}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

/** Columns per hour (24) or per day, for one metric. The peak is labelled. */
export function SeriesBars({ unit, points, metric }: { unit: 'hour' | 'day'; points: SeriesPoint[]; metric: Metric }) {
  const t = useT().commission
  const lang = useLang()
  const [hover, setHover] = useState<number | null>(null)
  const rows = useMemo(() => {
    if (unit === 'day') return points
    const by = new Map(points.map((p) => [Number(p.key), p]))
    return Array.from({ length: 24 }, (_, h) => by.get(h) ?? { key: String(h).padStart(2, '0'), sales: 0, commission: 0, orders: 0 })
  }, [unit, points])
  const label = (p: SeriesPoint) =>
    unit === 'hour' ? t.charts.hourRange(p.key.padStart(2, '0')) : fmtDate(new Date(`${p.key}T00:00:00`), { day: 'numeric', month: 'short' }, lang)
  const short = (p: SeriesPoint) => (unit === 'hour' ? p.key.padStart(2, '0') : label(p))
  const fmt = (v: number) => (metric === 'orders' ? fmtNumber(v) : rpShort(v, lang))
  const describe = (p: SeriesPoint) => `${t.charts.tipSales(rpShort(p.sales, lang))} · ${t.charts.tipCommission(rpShort(p.commission, lang))} · ${t.charts.tipOrders(p.orders)}`

  const max = Math.max(0, ...rows.map((p) => p[metric]))
  if (!rows.length || max === 0) return <NoData text={t.states.emptyChart} />
  const peak = rows.findIndex((p) => p[metric] === max)
  const h = hover == null ? null : rows[hover]
  return (
    <div className="grid gap-1" role="group" aria-label={unit === 'hour' ? t.charts.hourly : t.charts.daily}>
      <p className="text-xs text-muted-foreground">
        {t.charts.peak}: <span className="font-mono font-medium tabular-nums text-foreground">{fmt(max)}</span> · {label(rows[peak])}
      </p>
      <div className="relative mt-3" style={{ height: H }}>
        <div className="absolute inset-x-0 top-0 border-t border-border" />
        <div className="absolute inset-x-0 top-1/2 border-t border-border/50" />
        <span className="absolute -top-2 left-0 bg-card pr-1 font-mono text-[11px] tabular-nums text-muted-foreground">{fmt(max)}</span>
        <div className="absolute inset-x-0 bottom-0 border-t border-border" />
        <div className="absolute inset-0 flex items-end gap-[2px]">
          {rows.map((p, i) => (
            <button
              key={p.key}
              type="button"
              aria-label={`${label(p)}: ${describe(p)}`}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              className={cn('flex h-full min-w-0 flex-1 items-end justify-center rounded-sm', hover === i && 'bg-accent/40')}
            >
              <span
                className="w-3/4 max-w-6 rounded-t-[4px]"
                style={{ height: p[metric] > 0 ? Math.max(2, (p[metric] / max) * H) : 0, background: COLOR[metric], opacity: hover != null && hover !== i ? 0.55 : 1 }}
              />
            </button>
          ))}
        </div>
        {h && hover != null && (
          <Tip i={hover} n={rows.length}>
            <p className="font-medium">{label(h)}</p>
            <p className="font-mono tabular-nums">{fmt(h[metric])}</p>
            <p className="text-muted-foreground">{describe(h)}</p>
          </Tip>
        )}
      </div>
      <div className="flex justify-between text-[11px] text-muted-foreground">
        <span>{short(rows[0])}</span>
        {rows.length > 2 && <span>{short(rows[Math.floor(rows.length / 2)])}</span>}
        {rows.length > 1 && <span>{short(rows[rows.length - 1])}</span>}
      </div>
    </div>
  )
}
