import { fmtDate, fmtNumber, useLang, useT } from '@/lib/i18n'
import { deltaPct, pctText, rpShort, type CommissionSummary, type Tiles as TileData } from '@/lib/commission'
import { cn } from '@/lib/utils'

/** A CSV local time "YYYY-MM-DD HH:MM:SS" as a Date in this browser's zone. */
export function csvDate(s: string): Date {
  return new Date(s.replace(' ', 'T'))
}

interface TileProps {
  label: string
  value: string
  hint?: string
  delta?: Delta | null // undefined: no comparison line (the Klik tile)
  highlight?: boolean
}
type Delta = { text: string; tone: 'up' | 'down' | 'flat' } | { none: string; title?: string }

function Tile({ label, value, hint, delta, highlight }: TileProps) {
  return (
    <div className={cn('min-w-0 rounded-xl border bg-card px-4 py-3', highlight && 'border-[color-mix(in_oklab,var(--chart-shopee)_45%,transparent)] bg-[linear-gradient(180deg,color-mix(in_oklab,var(--chart-shopee)_10%,transparent),transparent)]')}>
      <p className="truncate text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 truncate font-mono text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="truncate text-xs text-muted-foreground">{hint}</p>}
      {delta && 'text' in delta && (
        <p className={cn('truncate text-xs tabular-nums', delta.tone === 'up' && 'text-ok', delta.tone === 'down' && 'text-bad', delta.tone === 'flat' && 'text-muted-foreground')}>{delta.text}</p>
      )}
      {delta && 'none' in delta && (
        <p className="truncate text-xs text-muted-foreground" title={delta.title}>
          {delta.none}
        </p>
      )}
    </div>
  )
}

/** The 8 summary tiles; each compares with the previous period when the data has it. */
export function Tiles({ summary, singleDay }: { summary: CommissionSummary; singleDay: boolean }) {
  const t = useT().commission.tiles
  const lang = useLang()
  const { tiles: now, prev, source } = summary
  const label = singleDay ? t.prevDay : t.prevPeriod
  const num = (n: number) => fmtNumber(Math.round(n), undefined, lang)
  const since = summary.range.since ? csvDate(summary.range.since) : null
  const missingDay = since ? fmtDate(new Date(since.getFullYear(), since.getMonth(), since.getDate() - 1), { day: 'numeric', month: 'short' }, lang) : undefined

  /** `worseWhenUp`: more cancelled / unpaid is bad news. */
  const vs = (k: keyof TileData, worseWhenUp = false): Delta => {
    const d = prev ? deltaPct(now[k] as number, prev[k] as number | null) : null
    if (d == null) return { none: t.vsNone(label), title: prev ? undefined : missingDay && t.noPrevTitle(missingDay) }
    const rounded = Math.round(d * 10) / 10
    const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : ''
    const tone = rounded === 0 ? 'flat' : (rounded > 0) !== worseWhenUp ? 'up' : 'down'
    return { text: t.vsPrev(label, `${sign}${pctText(Math.abs(rounded), lang)}`), tone }
  }

  const newPct = now.orders ? pctText((now.new_buyers / now.orders) * 100, lang) : pctText(0, lang)
  const minePct = now.commission ? pctText(((now.mine_commission ?? 0) / now.commission) * 100, lang) : pctText(0, lang)
  return (
    <div className="grid grid-cols-2 gap-2.5 @3xl/main:grid-cols-4">
      <Tile highlight label={t.commission} value={rpShort(now.commission, lang)} delta={vs('commission')} />
      <Tile label={t.sales} value={rpShort(now.sales, lang)} delta={vs('sales')} />
      <Tile label={t.rate} value={now.sales ? pctText(now.rate, lang) : '–'} hint={t.rateHint} delta={vs('rate')} />
      <Tile label={t.orders} value={num(now.orders)} hint={t.itemsSold(num(now.items_sold))} delta={vs('orders')} />
      <Tile label={t.newBuyers} value={num(now.new_buyers)} hint={t.newBuyersHint(newPct)} delta={vs('new_buyers')} />
      <Tile label={t.cancelled} value={now.cancelled_lines || now.orders ? pctText(now.cancel_rate, lang) : '–'} hint={t.cancelledHint(num(now.cancelled_lines), rpShort(now.refund, lang))} delta={vs('cancel_rate', true)} />
      <Tile label={t.unpaid} value={num(now.unpaid_orders)} hint={t.unpaidHint(rpShort(now.unpaid_sales, lang))} delta={vs('unpaid_orders', true)} />
      {source.matched && now.mine_commission != null ? (
        <Tile label={t.mine} value={rpShort(now.mine_commission, lang)} hint={t.mineHint(minePct, now.matched_products ?? 0)} delta={vs('mine_commission')} />
      ) : (
        <Tile label={t.clicks} value="—" hint={t.clicksNone} />
      )}
    </div>
  )
}
