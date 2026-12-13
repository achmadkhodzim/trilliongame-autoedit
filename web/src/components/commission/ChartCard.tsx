import { cn } from '@/lib/utils'

/** A chart card: title, optional right-side control, a hint line, then the chart. */
export function ChartCard({ title, hint, right, className, children }: { title: string; hint?: string; right?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <section className={cn('min-w-0 rounded-xl border bg-card p-3.5', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {right && <div className="ml-auto">{right}</div>}
      </div>
      {hint && <p className="mb-2.5 mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      {!hint && <div className="h-2.5" />}
      {children}
    </section>
  )
}

/** The hover/focus readout above bar `i` of `n`; stays inside the card at both ends. */
export function Tip({ i, n, children }: { i: number; n: number; children: React.ReactNode }) {
  const edge = i < 2 ? 0 : i > n - 3 ? 1 : 0.5
  return (
    <div
      className={cn('pointer-events-none absolute -top-1 z-10 -translate-y-full whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs shadow-m1', edge === 1 && '-translate-x-full', edge === 0.5 && '-translate-x-1/2')}
      style={{ left: `${((i + edge) / n) * 100}%` }}
    >
      {children}
    </div>
  )
}

export function NoData({ text, className }: { text: string; className?: string }) {
  return <p className={cn('flex min-h-[180px] items-center justify-center text-sm text-muted-foreground', className)}>{text}</p>
}
