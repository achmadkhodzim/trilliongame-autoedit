import { useState } from 'react'
import { cn } from '@/lib/utils'

export interface HBarRow {
  key: string
  name: string
  value: number
  label?: string
  tip?: string
  color?: string
}

/** Horizontal bars: a name column, the bar, the value at the tip. When one row is `selected` the rest dim. */
export function HBars({ rows, selected, onPick, ariaLabel }: { rows: HBarRow[]; selected?: string; onPick?: (key: string) => void; ariaLabel?: string }) {
  const [hover, setHover] = useState<string | null>(null)
  const dim = !!selected && rows.some((r) => r.key === selected) // a pick that isn't in these rows dims nothing
  const max = Math.max(0, ...rows.map((r) => r.value))
  return (
    <div className="grid gap-1" role={onPick ? 'group' : 'list'} aria-label={ariaLabel}>
      {rows.map((r) => {
        const on = selected === r.key
        const Row = onPick ? 'button' : 'div'
        return (
          <div key={r.key} className="relative">
            <Row
              {...(onPick ? { type: 'button' as const, onClick: () => onPick(r.key) } : { role: 'listitem', tabIndex: 0 })}
              aria-label={`${r.name}: ${r.label ?? r.value}${r.tip ? ` · ${r.tip}` : ''}`}
              aria-pressed={onPick ? on : undefined}
              onMouseEnter={() => setHover(r.key)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(r.key)}
              onBlur={() => setHover(null)}
              className={cn(
                'grid w-full grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)_4.5rem] items-center gap-2 rounded-md px-0.5 py-px text-left text-[12.5px] sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)_4.5rem]',
                onPick && 'cursor-pointer hover:bg-accent/40',
                dim && !on && 'opacity-55',
              )}
            >
              <span className={cn('truncate', on && 'font-semibold text-primary')}>{r.name}</span>
              <span className="block h-3.5">
                <span className="block h-full min-w-[2px] rounded-r-[4px]" style={{ width: max > 0 ? `${(r.value / max) * 100}%` : 0, background: r.color ?? 'var(--chart-shopee)' }} />
              </span>
              <span className="text-right font-mono tabular-nums text-muted-foreground">{r.label ?? r.value}</span>
            </Row>
            {hover === r.key && r.tip && (
              <div className="pointer-events-none absolute right-0 top-full z-10 -mt-px max-w-full rounded-md border bg-popover px-2 py-1 text-xs shadow-m1">
                <p className="font-medium">{r.name}</p>
                <p className="text-muted-foreground">{r.tip}</p>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
