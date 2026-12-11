import { type ReactNode } from 'react'
import { Link } from 'react-router-dom'

export function Tile({ label, value, hint, to, icon }: { label: string; value: string; hint?: string; to?: string; icon?: ReactNode }) {
  const body = (
    <>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon}
        {label}
        {to && <span className="ml-auto text-primary opacity-0 transition group-hover:opacity-100">→</span>}
      </p>
      <p className="mt-1 font-mono text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </>
  )
  return to ? (
    <Link to={to} className="group rounded-xl border bg-card px-4 py-3 transition hover:border-primary/60">
      {body}
    </Link>
  ) : (
    <div className="rounded-xl border bg-card px-4 py-3">{body}</div>
  )
}

export function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="size-2.5 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  )
}
