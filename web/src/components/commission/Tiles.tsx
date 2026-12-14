import { Clapperboard, Info, Link2, Radio, Share2 } from 'lucide-react'
import { useState } from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { fmtNumber, useLang, useT } from '@/lib/i18n'
import { deltaPct, pctText, rpShort, shortNum, signedPct, type Channel, type ChannelRow, type CommissionSummary, type Tiles as TileData } from '@/lib/commission'
import { cn } from '@/lib/utils'

/** A CSV local time "YYYY-MM-DD HH:MM:SS" as a Date in this browser's zone. */
export function csvDate(s: string): Date {
  return new Date(s.replace(' ', 'T'))
}

function Tile({ label, value, full, delta, info, on, onPick, pickLabel }: { label: string; value: string; full?: string; delta?: number | null; info?: string; on: boolean; onPick: () => void; pickLabel: string }) {
  const lang = useLang()
  return (
    <div className={cn('relative grid min-w-0 gap-1 overflow-hidden rounded-lg border bg-card px-3.5 py-3 transition-colors hover:border-foreground/25', on && 'border-primary/50 bg-primary/5 hover:border-primary/50')}>
      {/* the whole tile picks it; the info and the number keep their own hover */}
      <button type="button" aria-pressed={on} aria-label={pickLabel} onClick={onPick} className="absolute inset-0 rounded-lg" />
      {on && <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-primary" />}
      <p className={cn('pointer-events-none flex items-center gap-1 truncate text-[13px] text-muted-foreground', on && 'font-medium text-primary')}>
        {label}
        {info && (
          <span title={info} aria-label={info} tabIndex={0} onClick={onPick} className="pointer-events-auto relative inline-flex cursor-help text-muted-foreground/80 hover:text-foreground">
            <Info className="size-3.5" aria-hidden />
          </span>
        )}
      </p>
      <div className="pointer-events-none flex items-end justify-between gap-2">
        {full ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <p onClick={onPick} className="pointer-events-auto relative cursor-pointer truncate text-2xl font-semibold tabular-nums">{value}</p>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="tabular-nums">{full}</TooltipContent>
          </Tooltip>
        ) : (
          <p className="truncate text-2xl font-semibold tabular-nums">{value}</p>
        )}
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

type Metric = 'orders' | 'commission' | 'items_sold' | 'sales' | 'new_buyers' | 'rate'

/** "Laporan performa", Shopee style: six tiles with the change against the period before (when that is in the
 *  file) and one quiet line of the rest. Tapping a tile shows that number per channel underneath. */
export function Tiles({ summary, singleDay }: { summary: CommissionSummary; singleDay: boolean }) {
  const c = useT().commission
  const t = c.tiles
  const r = c.report
  const lang = useLang()
  const [pick, setPick] = useState<Metric>('orders')
  const { tiles: now, prev, source } = summary
  const num = (n: number) => fmtNumber(Math.round(n), undefined, lang)
  const rp = (n: number) => `Rp${num(n)}`
  const vs = (k: keyof TileData) => (prev ? deltaPct(now[k] as number, prev[k] as number | null) : null)

  const tiles: { key: Metric; label: string; value: string; full?: string; info: string }[] = [
    { key: 'orders', label: t.orders, value: shortNum(now.orders, lang), full: num(now.orders), info: r.ordersTip },
    { key: 'commission', label: r.commission, value: shortNum(now.commission, lang), full: rp(now.commission), info: r.commissionTip },
    { key: 'items_sold', label: r.sold, value: shortNum(now.items_sold, lang), full: num(now.items_sold), info: r.soldTip },
    { key: 'sales', label: r.sales, value: shortNum(now.sales, lang), full: rp(now.sales), info: r.salesTip },
    { key: 'new_buyers', label: t.newBuyers, value: shortNum(now.new_buyers, lang), full: num(now.new_buyers), info: r.newBuyersTip },
    { key: 'rate', label: t.rate, value: now.sales ? pctText(now.rate, lang) : '–', info: t.rateTip },
  ]
  const picked = tiles.find((x) => x.key === pick)!
  const bare = (label: string) => label.replace(/\s*\(Rp\)$/, '')
  // the picked number for one channel; a server older than this page has no sold / new-buyer split
  const cell = (row: ChannelRow | undefined): string => {
    if (!row) return pick === 'commission' || pick === 'sales' ? rp(0) : pick === 'rate' ? '–' : '0'
    if (pick === 'rate') return row.sales ? pctText((row.commission / row.sales) * 100, lang) : '–'
    const v = row[pick]
    if (v == null) return '–'
    return pick === 'commission' || pick === 'sales' ? rp(v) : num(v)
  }
  const byChannel = new Map(summary.channels.map((x) => [x.channel, x]))
  const channels = (['social', 'live', 'video', 'other'] as Channel[]).filter((ch) => ch !== 'other' || (byChannel.get(ch)?.orders ?? 0) > 0)

  return (
    <TooltipProvider delayDuration={150}>
      <section className="grid gap-3 rounded-xl border bg-card/40 p-3 sm:p-4" aria-label={r.title}>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold">{r.title}</h2>
          {prev && <span className="text-xs text-muted-foreground">{t.vsTitle(singleDay ? t.prevDay : t.prevPeriod)}</span>}
        </div>
        <div className="grid grid-cols-2 gap-2.5 @3xl/main:grid-cols-4">
          {tiles.map((x) => (
            <Tile
              key={x.key}
              label={x.label}
              value={x.value}
              full={x.full}
              info={x.info}
              delta={x.key === 'rate' && !now.sales ? null : vs(x.key)}
              on={pick === x.key}
              onPick={() => setPick(x.key)}
              pickLabel={r.pickTile(bare(x.label))}
            />
          ))}
        </div>
        <p className="flex flex-wrap gap-x-5 gap-y-1 px-0.5 text-[13px] tabular-nums text-muted-foreground">
          <Minor label={t.cancelled} value={`${num(now.cancelled_orders)} · ${rpShort(now.cancelled_value, lang)}`} />
          <Minor label={t.unpaid} value={`${num(now.unpaid_orders)} · ${rpShort(now.unpaid_sales, lang)}`} />
          {source.matched && now.mine_commission != null && <Minor label={t.mine} value={rpShort(now.mine_commission, lang)} />}
        </p>
        <div className="grid gap-1.5" aria-live="polite">
          <p className="text-[13px] text-muted-foreground">{r.breakdown(bare(picked.label))}</p>
          <div className={cn('grid rounded-lg border sm:divide-x max-sm:divide-y', channels.length === 4 ? 'sm:grid-cols-4' : 'sm:grid-cols-3')}>
            {channels.map((ch) => {
              const Icon = CHANNEL_ICON[ch]
              return (
                <div key={ch} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                  <span className="flex items-center gap-2"><Icon className={cn('size-4', CHANNEL_TINT[ch])} aria-hidden />{c.channels[ch]}</span>
                  <b className="font-semibold tabular-nums">{cell(byChannel.get(ch))}</b>
                </div>
              )
            })}
          </div>
        </div>
      </section>
    </TooltipProvider>
  )
}
