import { useState } from 'react'
import { heatmapFits, pctText, rpShort, type CommissionSummary, type PctFilter } from '@/lib/commission'
import { fmtNumber, useLang, useT } from '@/lib/i18n'
import { CardSwitch, ChartCard, NoData } from './ChartCard'
import { HBars, type HBarRow } from './HBars'
import { HourBars } from './HourBars'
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
  pct?: PctFilter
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
  const [catView, setCatView] = useState<'categories' | 'offers'>('categories')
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

  const withOrders = summary.channels.filter((c) => c.orders > 0)
  const channelRows: HBarRow[] = withOrders.map((c) => ({
    key: c.channel,
    name: t.channels[c.channel],
    value: c.commission,
    label: rpShort(c.commission, lang),
    tip: t.charts.channelTip(rpShort(c.commission, lang), rpShort(c.sales, lang), c.orders),
    color: 'var(--chart-tiktok)',
  }))
  const showChannels = withOrders.length > 1 // one channel is already told by the filter chips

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
  const tiles = summary.tiles
  const showHeat = !!heatmap && series.unit === 'day' && heatmapFits(series.points.length)
  const dayKeys = series.points.map((p) => p.key)
  const splitInfo = tiles.sales > 0 ? t.charts.splitInfo(pctText((summary.split.shopee / tiles.sales) * 100, lang), pctText((summary.split.xtra / tiles.sales) * 100, lang)) : undefined

  return (
    <div className="grid grid-cols-1 gap-3">
      <div className="grid grid-cols-1 gap-3 min-[1100px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <ChartCard
          title={series.unit === 'hour' ? t.charts.hourly : t.charts.daily}
          right={<MetricSwitch value={metric} onChange={setMetric} />}
        >
          <SeriesBars unit={series.unit} points={series.points} metric={metric} />
          {showHeat && heatmap && (
            <div className="mt-4 border-t pt-3">
              <HourBars cells={heatmap} days={dayKeys} />
            </div>
          )}
        </ChartCard>
        <ChartCard title={t.charts.pctTitle} info={t.charts.pctInfo}>
          <PctBars groups={summary.pct_groups} selected={pct} onPick={onPct} />
        </ChartCard>
      </div>

      <div className="grid gap-3 min-[1100px]:grid-cols-[minmax(0,0.8fr)_minmax(0,1.5fr)]">
        <ChartCard title={t.charts.storesTitle}>
          {storeRows.length ? <HBars rows={storeRows} selected={pickedStore} onPick={(k) => k !== '__others__' && onStore(k)} ariaLabel={t.charts.storesTitle} /> : <NoData text={empty} className="min-h-24" />}
        </ChartCard>
        <div className="min-w-0 empty:hidden">{storePanel}</div>
      </div>

      <div className={showChannels ? 'grid gap-3 min-[1100px]:grid-cols-2 min-[1400px]:grid-cols-4' : 'grid gap-3 min-[1100px]:grid-cols-3'}>
        {showChannels && (
          <ChartCard title={t.charts.channelsTitle}>
            {/* the counts ignore the channel filter, so the picked one is highlighted */}
            <HBars rows={channelRows} selected={channel} onPick={onChannel} ariaLabel={t.charts.channelsTitle} />
          </ChartCard>
        )}
        <ChartCard title={t.charts.splitTitle} info={splitInfo}>
          <Split shopee={summary.split.shopee} xtra={summary.split.xtra} />
        </ChartCard>
        <ChartCard
          title={t.charts.categoriesTitle}
          right={<CardSwitch label={t.charts.categoriesTitle} value={catView} onChange={setCatView} items={[['categories', l1 ? t.charts.categoriesL2 : t.charts.categoriesL1], ['offers', t.charts.offersLabel]]} />}
        >
          {(catView === 'categories' ? categoryRows : offerRows).length ? (
            <HBars rows={catView === 'categories' ? categoryRows : offerRows} ariaLabel={catView === 'categories' ? (l1 ? t.charts.categoriesL2 : t.charts.categoriesL1) : t.charts.offersLabel} />
          ) : (
            <NoData text={empty} className="min-h-24" />
          )}
        </ChartCard>
        <ChartCard title={t.charts.delayTitle} info={t.charts.delayInfo}>
          {hasDelay ? <HBars rows={delayRows} ariaLabel={t.charts.delayTitle} /> : <NoData text={empty} className="min-h-24" />}
        </ChartCard>
      </div>
    </div>
  )
}
