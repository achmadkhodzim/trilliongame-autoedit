import { useState } from 'react'
import { PctBadge } from '@/components/PctBadge'
import { pctBands, pctText, rankRates, ratePct, rpShort, type PctFilter, type PctGroup, type PctMeasure } from '@/lib/commission'
import { useLang, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { CardSwitch, NoData } from './ChartCard'

const SHOWN = 8
const BAND_BG = { bad: 'bg-bad', warn: 'bg-warn', ok: 'bg-ok' } as const

/** Per commission rate: one bar splitting the money over the owner's three bands, then the rates biggest
 *  first (commission or sales), each a row with its badge, a bar, the rupiah and its products. Tap a row
 *  to filter the page to that rate. */
export function PctBars({ groups, selected, onPick }: { groups: PctGroup[]; selected?: PctFilter; onPick?: (pct: number) => void }) {
  const t = useT().commission
  const c = t.charts
  const lang = useLang()
  const [measure, setMeasure] = useState<PctMeasure>('commission')
  const [all, setAll] = useState(false)
  const rows = rankRates(groups, measure)
  const bands = pctBands(groups, measure)
  const max = Math.max(0, ...rows.map((g) => g[measure]))
  if (!rows.length || max === 0) return <NoData text={t.states.emptyChart} />
  const on = (g: PctGroup) => !!selected && selected.min === g.pct && selected.max === g.pct && selected.lt == null
  const shown = all ? rows : rows.slice(0, SHOWN)

  return (
    <div className="grid min-w-0 gap-3" role="group" aria-label={c.pctTitle}>
      <div className="flex justify-end">
        <CardSwitch value={measure} onChange={setMeasure} label={c.pctMeasure} items={[['commission', c.metricCommission], ['sales', c.metricSales]]} />
      </div>
      <div className="grid gap-1.5">
        <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-muted">
          {bands.filter((b) => b.share > 0).map((b) => (
            <span key={b.tier} className={BAND_BG[b.tier]} style={{ width: `${b.share * 100}%` }} />
          ))}
        </div>
        <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
          {bands.map((b) => (
            <span key={b.tier} className="flex items-center gap-1.5">
              <i className={cn('size-2 rounded-full', BAND_BG[b.tier])} />
              {c.bands[b.tier]} <b className="font-semibold text-foreground">{pctText(b.share * 100, lang)}</b>
              {b.value > 0 && <span>· {rpShort(b.value, lang)}</span>}
            </span>
          ))}
        </p>
      </div>
      <div className="grid gap-0.5">
        <div className="grid grid-cols-[4rem_minmax(0,1fr)_5.5rem_3rem] gap-2.5 px-1.5 text-[11px] text-muted-foreground">
          <span>{c.colRate}</span>
          <span />
          <span className="text-right">{measure === 'commission' ? c.metricCommission : c.metricSales}</span>
          <span className="text-right">{c.colProducts}</span>
        </div>
        <div className={cn('grid', all && 'max-h-80 overflow-y-auto overscroll-contain')}>
          {shown.map((g) => (
            <button
              key={g.pct}
              type="button"
              aria-pressed={on(g)}
              onClick={onPick ? () => onPick(g.pct) : undefined}
              title={`${c.pctTip(ratePct(g.pct, lang))}: ${c.tipSales(rpShort(g.sales, lang))} · ${c.tipCommission(rpShort(g.commission, lang))} · ${c.pctTipCount(g.items, g.stores)}`}
              className={cn(
                'grid grid-cols-[4rem_minmax(0,1fr)_5.5rem_3rem] items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left text-sm hover:bg-foreground/[0.06]',
                on(g) && 'bg-primary/10 ring-1 ring-primary/50 hover:bg-primary/10',
              )}
            >
              <span><PctBadge value={g.pct} /></span>
              <span className="h-2.5 rounded-full bg-foreground/[0.06]">
                <span className="block h-full rounded-full bg-primary/70" style={{ width: g[measure] > 0 ? `${Math.max(1.5, (g[measure] / max) * 100)}%` : 0 }} />
              </span>
              <span className="text-right tabular-nums">{rpShort(g[measure], lang)}</span>
              <span className="text-right text-xs text-muted-foreground tabular-nums">{g.items}</span>
            </button>
          ))}
        </div>
        {rows.length > SHOWN && (
          <button type="button" onClick={() => setAll(!all)} className="justify-self-start px-1.5 pt-1 text-xs text-muted-foreground hover:text-foreground">
            {all ? c.showFewerRates : c.showAllRates(rows.length - SHOWN)}
          </button>
        )}
      </div>
    </div>
  )
}
