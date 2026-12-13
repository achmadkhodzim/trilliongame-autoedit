import { Info } from 'lucide-react'
import { fmtNumber, useLang, useT } from '@/lib/i18n'
import { deltaPct, pctText, rpShort, type CommissionSummary, type Tiles as TileData } from '@/lib/commission'

/** A CSV local time "YYYY-MM-DD HH:MM:SS" as a Date in this browser's zone. */
export function csvDate(s: string): Date {
  return new Date(s.replace(' ', 'T'))
}

function Tile({ label, value, delta, title, info }: { label: string; value: string; delta?: string | null; title?: string; info?: string }) {
  return (
    <div className="min-w-0 rounded-xl border bg-card px-4 py-3">
      <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
        {label}
        {info && (
          <span title={info} aria-label={info} tabIndex={0} className="inline-flex cursor-help text-muted-foreground/80 hover:text-foreground">
            <Info className="size-3.5" aria-hidden />
          </span>
        )}
      </p>
      <p className="mt-0.5 truncate text-2xl font-semibold tabular-nums">{value}</p>
      {delta && (
        <p className="truncate text-xs tabular-nums text-muted-foreground" title={title}>
          {delta}
        </p>
      )}
    </div>
  )
}

function Minor({ label, value }: { label: string; value: string }) {
  return (
    <span className="whitespace-nowrap">
      {label} <b className="ml-1 font-semibold text-foreground">{value}</b>
    </span>
  )
}

/** The four main tiles with a change chip (only when the previous period is in the data) and one quiet line of the rest. */
export function Tiles({ summary, singleDay }: { summary: CommissionSummary; singleDay: boolean }) {
  const t = useT().commission.tiles
  const lang = useLang()
  const { tiles: now, prev, source } = summary
  const label = singleDay ? t.prevDay : t.prevPeriod
  const num = (n: number) => fmtNumber(Math.round(n), undefined, lang)

  const vs = (k: keyof TileData): string | null => {
    const d = prev ? deltaPct(now[k] as number, prev[k] as number | null) : null
    if (d == null) return null
    const rounded = Math.round(d * 10) / 10
    return `${rounded > 0 ? '▲ ' : rounded < 0 ? '▼ ' : ''}${pctText(Math.abs(rounded), lang)}`
  }
  const title = t.vsTitle(label)

  return (
    <div className="grid gap-2.5">
      <div className="grid grid-cols-2 gap-2.5 @3xl/main:grid-cols-4">
        <Tile label={t.commission} value={rpShort(now.commission, lang)} delta={vs('commission')} title={title} />
        <Tile label={t.sales} value={rpShort(now.sales, lang)} delta={vs('sales')} title={title} />
        <Tile label={t.orders} value={num(now.orders)} delta={vs('orders')} title={title} />
        <Tile label={t.rate} value={now.sales ? pctText(now.rate, lang) : '–'} delta={vs('rate')} title={title} info={t.rateTip} />
      </div>
      <p className="flex flex-wrap gap-x-5 gap-y-1 px-0.5 text-[13px] tabular-nums text-muted-foreground">
        <Minor label={t.newBuyers} value={num(now.new_buyers)} />
        <Minor label={t.cancelled} value={now.cancelled_lines || now.orders ? pctText(now.cancel_rate, lang) : '–'} />
        <Minor label={t.unpaid} value={`${num(now.unpaid_orders)} · ${rpShort(now.unpaid_sales, lang)}`} />
        {source.matched && now.mine_commission != null && <Minor label={t.mine} value={rpShort(now.mine_commission, lang)} />}
      </p>
    </div>
  )
}
