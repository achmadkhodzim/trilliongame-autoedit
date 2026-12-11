import { ChevronLeft, ChevronRight } from 'lucide-react'
import { DateRangePicker } from '@/components/DateRangePicker'
import { useNow } from '@/components/jobActivity'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { canStepForward, pickDay, stepDay, type Daybook } from '@/lib/daybook'
import { fmtDate, useT } from '@/lib/i18n'
import { rangeFor, rangeLabel, type RangeChoice } from '@/lib/dateRange'
import { DayBars } from './DayBars'
import { StageTiles } from './NowStrip'
import { Swatch, Tile } from './Tile'

const DONE = 'var(--chart-done)'
const SHOPEE = 'var(--chart-shopee)'
const TIKTOK = 'var(--chart-tiktok)'

const dayLabel = (day: string) => {
  const [y, m, d] = day.split('-').map(Number)
  return fmtDate(new Date(y, m - 1, d), { day: 'numeric', month: 'short' })
}

export function DayView({ book, error, choice, onChoice }: { book: Daybook | undefined; error?: string; choice: RangeChoice; onChoice: (c: RangeChoice) => void }) {
  const t = useT()
  const d = t.dashboard
  const now = useNow(60000)
  const label = rangeLabel(choice, now)
  const lastDay = (() => {
    const t = new Date((rangeFor(choice, now).to - 1) * 1000)
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
  })()
  const rows = (book?.days ?? []).map((x) => ({ ...x, label: dayLabel(x.day) }))
  const totals = book?.totals
  const num = (n: number | undefined) => (n == null ? '–' : String(n))
  return (
    <section className="grid gap-4 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button size="icon" variant="outline" className="size-11 md:size-9" aria-label={d.prevDay} onClick={() => onChoice(stepDay(choice, now, -1))}>
            <ChevronLeft />
          </Button>
          <h2 className="min-w-28 px-2 text-center text-sm font-semibold">{label}</h2>
          <Button size="icon" variant="outline" className="size-11 md:size-9" aria-label={d.nextDay} disabled={!canStepForward(choice, now)} onClick={() => onChoice(stepDay(choice, now, 1))}>
            <ChevronRight />
          </Button>
        </div>
        <DateRangePicker value={choice} onChange={onChoice} />
      </div>

      <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-3">
        <Tile label={d.edited} value={num(totals?.edited)} hint={totals ? d.markedReadyN(totals.marked_ready) : undefined} />
        <Tile label={d.postedShopee} value={num(totals?.shopee)} icon={<Swatch color={SHOPEE} label="" />} />
        <Tile label={d.postedTiktok} value={num(totals?.tiktok)} icon={<Swatch color={TIKTOK} label="" />} />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @3xl/main:grid-cols-2">
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">{d.edited} · {d.last14}</CardTitle>
          </CardHeader>
          <CardContent>
            <DayBars
              days={rows.map((x) => ({ day: x.day, label: x.label, values: [x.edited] }))}
              series={[{ label: d.edited, color: DONE }]}
              empty={book ? d.noActivity : (error ?? t.common.loading)}
              selected={lastDay}
              onPick={(day) => onChoice(pickDay(day, now))}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">{d.postsPerDay} · {d.last14}</CardTitle>
            <div className="flex gap-3 text-xs text-muted-foreground">
              <Swatch color={SHOPEE} label="Shopee" />
              <Swatch color={TIKTOK} label="TikTok" />
            </div>
          </CardHeader>
          <CardContent>
            <DayBars
              days={rows.map((x) => ({ day: x.day, label: x.label, values: [x.shopee, x.tiktok] }))}
              series={[{ label: 'Shopee', color: SHOPEE }, { label: 'TikTok', color: TIKTOK }]}
              empty={book ? d.noActivity : (error ?? t.common.loading)}
              selected={lastDay}
              onPick={(day) => onChoice(pickDay(day, now))}
            />
          </CardContent>
        </Card>
      </div>

      {book?.then && (
        <div className="grid gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">{d.waitingThen} · {label}</h3>
          <StageTiles stages={book.then} links={false} />
        </div>
      )}
    </section>
  )
}
