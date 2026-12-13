import { useState } from 'react'
import { pctText, rpShort, type CommissionSummary } from '@/lib/commission'
import { fmtNumber, useLang, useT } from '@/lib/i18n'
import { ChartCard, NoData } from './ChartCard'
import { HBars, type HBarRow } from './HBars'
import { Heatmap } from './Heatmap'
import { PctBars } from './PctBars'
import { MetricSwitch, SeriesBars, type Metric } from './SeriesBars'
import { Split } from './Split'

const TOP_STORES = 10
const TOP_CATEGORIES = 6

/** Every Komisi chart, laid out like the approved mockup. `storePanel` is the slot next to the top stores. */
export function ChartsSection({
  summary,
  pct,
  channel,
  l1,
  pickedStore,
  storePanel,
  onPct,
  onChannel,
  onStore,
}: {
  summary: CommissionSummary
  pct?: [number, number]
  channel?: string
  l1?: string // a picked category: the chart then lists its sub-categories
  pickedStore?: string
  storePanel?: React.ReactNode
  onPct: (p: number) => void
  onChannel: (c: string) => void
  onStore: (shopId: string) => void
}) {
  const t = useT().commission
  const lang = useLang()
  const [metric, setMetric] = useState<Metric>('sales')
  const { series, heatmap } = summary
  const empty = t.states.emptyChart

  const top = summary.stores.slice(0, TOP_STORES)
  const rest = summary.stores.slice(TOP_STORES)
  const storeRows: HBarRow[] = [
    ...top.map((s) => ({
      key: s.shop_id,
      name: s.name,
      value: s.commission,
      label: rpShort(s.commission, lang),
      tip: t.charts.storeTip(pctText(s.rate, lang), rpShort(s.sales, lang), fmtNumber(s.sold), s.products),
    })),
    ...(rest.length
      ? [{ key: '__others__', name: t.charts.storeOthers(rest.length), value: rest.reduce((a, s) => a + s.commission, 0), label: rpShort(rest.reduce((a, s) => a + s.commission, 0), lang), color: 'var(--muted-foreground)' }]
      : []),
  ]

  const channelRows: HBarRow[] = summary.channels.map((c) => ({
    key: c.channel,
    name: t.channels[c.channel],
    value: c.commission,
    label: rpShort(c.commission, lang),
    tip: t.charts.channelTip(rpShort(c.commission, lang), rpShort(c.sales, lang), c.orders),
    color: 'var(--chart-tiktok)',
  }))
  const raw = [...new Set(summary.channels.flatMap((c) => c.raw))].filter(Boolean)

  const categoryRows: HBarRow[] = [...summary.categories]
    .sort((a, b) => b.commission - a.commission)
    .slice(0, TOP_CATEGORIES)
    .map((c) => ({ key: c.name, name: c.name, value: c.commission, label: rpShort(c.commission, lang), tip: t.charts.tipSales(rpShort(c.sales, lang)), color: 'var(--chart-shopee)' }))
  const offerRows: HBarRow[] = [...summary.offers]
    .sort((a, b) => b.commission - a.commission)
    .map((o) => ({
      key: o.offer,
      name: (t.offers as Record<string, string>)[o.offer] ?? o.offer,
      value: o.commission,
      label: rpShort(o.commission, lang),
      tip: t.charts.tipSales(rpShort(o.sales, lang)),
      color: 'var(--chart-done)',
    }))
  const delayRows: HBarRow[] = summary.delay.map((d) => ({
    key: d.bucket,
    name: t.charts.delayBuckets[d.bucket],
    value: d.orders,
    label: fmtNumber(d.orders),
    tip: t.charts.delayTip(d.orders),
    color: 'var(--chart-tiktok)',
  }))
  const hasDelay = delayRows.some((r) => r.value > 0)
  const total = summary.tiles.sales

  return (
    <div className="grid gap-3">
      <div className="grid gap-3 min-[1100px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <ChartCard
          title={series.unit === 'hour' ? t.charts.hourly : t.charts.daily}
          hint={series.unit === 'hour' ? t.charts.hourlyHint : t.charts.dailyHint}
          right={<MetricSwitch value={metric} onChange={setMetric} />}
        >
          <SeriesBars unit={series.unit} points={series.points} metric={metric} />
          {heatmap && (
            <div className="mt-4 border-t pt-3">
              <Heatmap cells={heatmap} />
            </div>
          )}
        </ChartCard>
        <ChartCard title={t.charts.pctTitle} hint={t.charts.pctHint}>
          <PctBars groups={summary.pct_groups} selected={pct} onPick={onPct} />
        </ChartCard>
      </div>

      <div className="grid gap-3 min-[1100px]:grid-cols-[minmax(0,0.8fr)_minmax(0,1.5fr)]">
        <ChartCard title={t.charts.storesTitle} hint={t.charts.storesHint}>
          {storeRows.length ? <HBars rows={storeRows} selected={pickedStore} onPick={(k) => k !== '__others__' && onStore(k)} ariaLabel={t.charts.storesTitle} /> : <NoData text={empty} className="min-h-24" />}
        </ChartCard>
        <div className="min-w-0 empty:hidden">{storePanel}</div>
      </div>

      <div className="grid gap-3 min-[1100px]:grid-cols-2 min-[1400px]:grid-cols-4">
        <ChartCard title={t.charts.channelsTitle} hint={t.charts.channelsHint}>
          {/* the counts ignore the channel filter, so all four stay and the picked one is highlighted */}
          <HBars rows={channelRows} selected={channel} onPick={onChannel} ariaLabel={t.charts.channelsTitle} />
          {raw.length > 0 && <p className="mt-2.5 text-xs text-muted-foreground">{t.charts.channelsNote(raw.join(', '))}</p>}
        </ChartCard>
        <ChartCard title={t.charts.splitTitle} hint={t.charts.splitHint}>
          <Split shopee={summary.split.shopee} xtra={summary.split.xtra} sales={total} />
        </ChartCard>
        <ChartCard title={t.charts.categoriesTitle} hint={t.charts.categoriesHint}>
          {categoryRows.length || offerRows.length ? (
            <div className="grid gap-3">
              {categoryRows.length > 0 && <HBars rows={categoryRows} ariaLabel={l1 ? t.charts.categoriesL2 : t.charts.categoriesL1} />}
              {offerRows.length > 0 && <HBars rows={offerRows} ariaLabel={t.charts.offersLabel} />}
            </div>
          ) : (
            <NoData text={empty} className="min-h-24" />
          )}
        </ChartCard>
        <ChartCard title={t.charts.delayTitle} hint={t.charts.delayHint}>
          {hasDelay ? <HBars rows={delayRows} ariaLabel={t.charts.delayTitle} /> : <NoData text={empty} className="min-h-24" />}
        </ChartCard>
      </div>
    </div>
  )
}
