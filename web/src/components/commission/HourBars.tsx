import { useMemo, useState } from 'react'
import { busiestHours, hourStats, type DayGroup, type HeatCell } from '@/lib/commission'
import { fmtDate, fmtNumber, useLang, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { CardSwitch, NoData, Tip } from './ChartCard'

const H = 120
const hh = (h: number) => String(h).padStart(2, '0')

/** Orders per hour of a usual day over the period: 24 bars of the median day, the busiest three stronger.
 *  The same height for 2 days or 90; a promo day shows in the tooltip (total, busiest day), not in the bars. */
export function HourBars({ cells, days }: { cells: HeatCell[]; days: string[] }) {
  const t = useT().commission.charts
  const lang = useLang()
  const [group, setGroup] = useState<DayGroup>('all')
  const [hover, setHover] = useState<number | null>(null)
  const stats = useMemo(() => hourStats(cells, days, group), [cells, days, group])
  const top = busiestHours(stats, 3)
  const max = Math.max(0, ...stats.map((s) => s.typical))
  const num = (n: number) => fmtNumber(Math.round(n * 10) / 10, { maximumFractionDigits: 1 }, lang)
  const span = (h: number) => `${hh(h)}.00–${hh((h + 1) % 24)}.00`
  const dayText = (d: string) => fmtDate(new Date(`${d}T00:00:00`), { day: 'numeric', month: 'short' }, lang)
  const s = hover == null ? null : stats[hover]

  return (
    <div className="grid gap-2" role="group" aria-label={t.byHour}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs">
          <span className="font-semibold">{t.byHour}</span> <span className="text-muted-foreground">· {t.usualDay}</span>
        </p>
        <CardSwitch value={group} onChange={setGroup} label={t.dayGroup} items={[['all', t.groups.all], ['weekday', t.groups.weekday], ['weekend', t.groups.weekend]]} />
      </div>
      {!stats[0].days || max === 0 ? (
        <NoData text={t.noUsualHour} className="min-h-24" />
      ) : (
        <>
          <div className="relative mt-2" style={{ height: H }}>
            <div className="absolute inset-x-0 top-0 border-t border-border/50" />
            <span className="absolute -top-2 left-0 bg-card pr-1 text-[11px] tabular-nums text-muted-foreground">{num(max)}</span>
            <div className="absolute inset-x-0 bottom-0 border-t border-border" />
            <div className="absolute inset-0 flex items-end gap-[2px]">
              {stats.map((x, i) => (
                <button
                  key={x.hour}
                  type="button"
                  aria-label={`${span(x.hour)}: ${t.hourTip(num(x.typical), fmtNumber(x.total, undefined, lang), x.days)}`}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  className={cn('flex h-full min-w-0 flex-1 items-end justify-center rounded-sm', hover === i && 'bg-accent/40')}
                >
                  <span
                    className="w-3/4 max-w-6 rounded-t-[4px]"
                    style={{
                      height: x.typical > 0 ? Math.max(2, (x.typical / max) * H) : 0,
                      background: 'var(--chart-tiktok)',
                      opacity: top.includes(x.hour) ? 1 : 0.45,
                    }}
                  />
                </button>
              ))}
            </div>
            {s && hover != null && (
              <Tip i={hover} n={24}>
                <p className="font-medium">{span(s.hour)}</p>
                <p className="tabular-nums">{t.usually(num(s.typical))}</p>
                <p className="text-muted-foreground tabular-nums">{t.hourTotal(fmtNumber(s.total, undefined, lang), s.days)}</p>
                {s.peak && <p className="text-muted-foreground tabular-nums">{t.hourPeak(dayText(s.peak.day), fmtNumber(s.peak.orders, undefined, lang))}</p>}
              </Tip>
            )}
          </div>
          <div className="grid text-[11px] text-muted-foreground" style={{ gridTemplateColumns: 'repeat(24, minmax(0, 1fr))' }}>
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="flex justify-center">{[0, 6, 12, 18, 23].includes(h) && h}</span>
            ))}
          </div>
          {top.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {t.busiest} {top.slice(0, 2).map((h, i) => (
                <span key={h}>{i > 0 && ` ${t.and} `}<b className="font-semibold text-foreground">{span(h)}</b></span>
              ))}
            </p>
          )}
        </>
      )}
    </div>
  )
}
