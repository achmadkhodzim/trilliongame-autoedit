import { Info } from 'lucide-react'
import { cn } from '@/lib/utils'

/** A small (i) with the explanation in a tooltip, for the few cards that need one. */
export function InfoDot({ text }: { text: string }) {
  return (
    <span title={text} aria-label={text} tabIndex={0} className="inline-flex cursor-help text-muted-foreground/80 hover:text-foreground">
      <Info className="size-3.5" aria-hidden />
    </span>
  )
}

/** A chart card: the title (with an optional (i) tooltip), an optional right-side control, then the chart. */
export function ChartCard({ title, info, sub, right, className, children }: { title: string; info?: string; sub?: string; right?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <section className={cn('min-w-0 rounded-xl border bg-card p-3.5', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {info && <InfoDot text={info} />}
        {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
        {right && <div className="ml-auto">{right}</div>}
      </div>
      <div className="h-2.5" />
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

/** A small segmented switch for a card (two or three views of the same card). */
export function CardSwitch<T extends string>({ value, items, onChange, label }: { value: T; items: [T, string][]; onChange: (v: T) => void; label?: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border p-0.5">
      {items.map(([k, text]) => (
        <button
          key={k}
          type="button"
          aria-pressed={value === k}
          onClick={() => onChange(k)}
          className={cn('rounded-md px-2.5 py-1 text-xs text-muted-foreground', value === k && 'bg-accent font-medium text-foreground')}
        >
          {text}
        </button>
      ))}
    </div>
  )
}
