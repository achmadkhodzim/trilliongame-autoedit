import { Clapperboard, Info, Link2, Radio, Share2 } from 'lucide-react'
import { fmtNumber, useLang, useT } from '@/lib/i18n'
import { deltaPct, pctText, rpShort, shortNum, signedPct, type Channel, type CommissionSummary, type Tiles as TileData } from '@/lib/commission'
import { cn } from '@/lib/utils'

/** A CSV local time "YYYY-MM-DD HH:MM:SS" as a Date in this browser's zone. */
export function csvDate(s: string): Date {
  return new Date(s.replace(' ', 'T'))
}

function Tile({ label, value, full, delta, info }: { label: string; value: string; full?: string; delta?: number | null; info?: string }) {
  const lang = useLang()
  return (
    <div className="grid min-w-0 gap-1 rounded-lg border bg-card px-3.5 py-3">
      <p className="flex items-center gap-1 truncate text-[13px] text-muted-foreground">
        {label}
        {info && (
          <span title={info} aria-label={info} tabIndex={0} className="inline-flex cursor-help text-muted-foreground/80 hover:text-foreground">
            <Info className="size-3.5" aria-hidden />
          </span>
        )}
      </p>
      <div className="flex items-end justify-between gap-2">
        <p className="truncate text-2xl font-semibold tabular-nums" title={full}>{value}</p>
        {delta != null && (
          <span className={cn('shrink-0 pb-1 text-xs tabular-nums', delta < 0 ? 'text-bad' : delta > 0 ? 'text-ok' : 'text-muted-foreground')}>{signedPct(delta, lang)}</span>
        )}
      </div>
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

const CHANNEL_ICON: Record<Channel, typeof Share2> = { social: Share2, live: Radio, video: Clapperboard, other: Link2 }
const CHANNEL_TINT: Record<Channel, string> = { social: 'text-sky-500', live: 'text-amber-500', video: 'text-orange-500', other: 'text-muted-foreground' }

/** "Laporan performa", Shopee style: six tiles with the change against the period before (when that is in the
 *  file), one quiet line of the rest, and the orders per channel. */
export function Tiles({ summary, singleDay }: { summary: CommissionSummary; singleDay: boolean }) {
  const c = useT().commission
  const t = c.tiles
  const r = c.report
  const lang = useLang()
  const { tiles: now, prev, source } = summary
  const num = (n: number) => fmtNumber(Math.round(n), undefined, lang)
  const vs = (k: keyof TileData) => (prev ? deltaPct(now[k] as number, prev[k] as number | null) : null)
  const byChannel = new Map(summary.channels.map((x) => [x.channel, x.orders]))
  const channels = (['social', 'live', 'video', 'other'] as Channel[]).filter((ch) => ch !== 'other' || (byChannel.get(ch) ?? 0) > 0)

  return (
    <section className="grid gap-3 rounded-xl border bg-card/40 p-3 sm:p-4" aria-label={r.title}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold">{r.title}</h2>
        {prev && <span className="text-xs text-muted-foreground">{t.vsTitle(singleDay ? t.prevDay : t.prevPeriod)}</span>}
      </div>
      <div className="grid grid-cols-2 gap-2.5 @3xl/main:grid-cols-4">
        <Tile label={t.orders} value={shortNum(now.orders, lang)} full={num(now.orders)} delta={vs('orders')} info={r.ordersTip} />
        <Tile label={r.commission} value={shortNum(now.commission, lang)} full={`Rp${num(now.commission)}`} delta={vs('commission')} info={r.commissionTip} />
        <Tile label={r.sold} value={shortNum(now.items_sold, lang)} full={num(now.items_sold)} delta={vs('items_sold')} info={r.soldTip} />
        <Tile label={r.sales} value={shortNum(now.sales, lang)} full={`Rp${num(now.sales)}`} delta={vs('sales')} info={r.salesTip} />
        <Tile label={t.newBuyers} value={shortNum(now.new_buyers, lang)} full={num(now.new_buyers)} delta={vs('new_buyers')} info={r.newBuyersTip} />
        <Tile label={t.rate} value={now.sales ? pctText(now.rate, lang) : '–'} delta={now.sales ? vs('rate') : null} info={t.rateTip} />
      </div>
      <p className="flex flex-wrap gap-x-5 gap-y-1 px-0.5 text-[13px] tabular-nums text-muted-foreground">
        <Minor label={t.cancelled} value={`${num(now.cancelled_orders)} · ${rpShort(now.cancelled_value, lang)}`} />
        <Minor label={t.unpaid} value={`${num(now.unpaid_orders)} · ${rpShort(now.unpaid_sales, lang)}`} />
        {source.matched && now.mine_commission != null && <Minor label={t.mine} value={rpShort(now.mine_commission, lang)} />}
      </p>
      <div className="grid gap-1.5">
        <p className="text-[13px] text-muted-foreground">{r.breakdown}</p>
        <div className={cn('grid rounded-lg border sm:divide-x max-sm:divide-y', channels.length === 4 ? 'sm:grid-cols-4' : 'sm:grid-cols-3')}>
          {channels.map((ch) => {
            const Icon = CHANNEL_ICON[ch]
            return (
              <div key={ch} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                <span className="flex items-center gap-2"><Icon className={cn('size-4', CHANNEL_TINT[ch])} aria-hidden />{c.channels[ch]}</span>
                <b className="font-semibold tabular-nums">{num(byChannel.get(ch) ?? 0)}</b>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
