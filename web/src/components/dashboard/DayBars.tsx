import { useState } from 'react'
import { dayKey } from '@/lib/dateRange'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export type Series = { label: string; color: string }
export type DayValues = { day: string; label: string; values: number[] }

/** Stacked columns, one per day: the first series at the base, 2px surface gap between parts. */
export function DayBars({ days, series, empty: emptyText, onPick, selected }: { days: DayValues[]; series: Series[]; empty: string; onPick?: (day: string) => void; selected?: string }) {
  const t = useT().dashboard
  const [hover, setHover] = useState<number | null>(null)
  const sum = (d: DayValues) => d.values.reduce((a, b) => a + b, 0)
  const max = Math.max(1, ...days.map(sum))
  const empty = days.every((d) => sum(d) === 0)
  const H = 128
  const h = hover == null ? null : days[hover]
  const today = dayKey(new Date())
  const describe = (d: DayValues) => series.map((s, i) => `${d.values[i]} ${s.label}`).join(' · ')
  return (
    <div className="grid gap-1">
      <div className="relative" style={{ height: H }}>
        {/* recessive grid: top value and baseline */}
        <div className="absolute inset-x-0 top-0 border-t border-dashed border-border" />
        {!empty && <span className="absolute -top-2 right-0 bg-card pl-1 font-mono text-[10px] tabular-nums text-muted-foreground">{max}</span>}
        <div className="absolute inset-x-0 bottom-0 border-t border-border" />
        {empty && <p className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">{emptyText}</p>}
        <div className="absolute inset-0 flex items-end gap-[2px]">
          {days.map((d, i) => {
            const parts = d.values.map((v, k) => ({ v, k })).filter((p) => p.v > 0) // base first
            return (
              <button
                key={d.day}
                type="button"
                aria-label={`${d.label}: ${describe(d)}`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                onClick={onPick ? () => onPick(d.day) : undefined}
                className={cn('flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-[2px] rounded-sm', (hover === i || selected === d.day) && 'bg-accent/40', selected === d.day && 'ring-1 ring-primary/60', onPick && 'cursor-pointer')}
              >
                {[...parts].reverse().map((p, n) => (
                  <span
                    key={p.k}
                    className={cn('w-3/4 max-w-10', n === 0 && 'rounded-t-[4px]')}
                    style={{ height: Math.max(2, (p.v / max) * H - (p.k === parts[0].k ? 0 : 2)), background: series[p.k].color }}
                  />
                ))}
                {!parts.length && <span className="h-px w-3/4" />}
              </button>
            )
          })}
        </div>
        {h && (
          <div
            className={cn(
              'pointer-events-none absolute -top-1 z-10 -translate-y-full whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs shadow-m1',
              hover! < 2 ? '' : hover! > days.length - 3 ? '-translate-x-full' : '-translate-x-1/2',
            )}
            style={{ left: `${((hover! + (hover! < 2 ? 0 : hover! > days.length - 3 ? 1 : 0.5)) / days.length) * 100}%` }}
          >
            <p className="font-medium">{h.label}</p>
            <p className="text-muted-foreground">{describe(h)}</p>
          </div>
        )}
      </div>
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span>{days[0]?.label}</span>
        {days.length > 2 && <span>{days[Math.floor(days.length / 2)]?.label}</span>}
        {days.length > 1 && <span>{days.at(-1)?.day === today ? t.today : days.at(-1)?.label}</span>}
      </div>
    </div>
  )
}
