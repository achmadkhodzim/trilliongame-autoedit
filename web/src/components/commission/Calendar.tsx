import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useMemo } from 'react'
import { bestDay, monthCells, monthStats, pctText, rpShort, shiftMonth, type SeriesPoint, type YearMonth } from '@/lib/commission'
import { dayKey } from '@/lib/dateRange'
import { fmtDate, fmtNumber, useLang, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const BAR = 'h-1 overflow-hidden rounded-full bg-foreground/10'

/** The month as a Monday-first grid (a list on narrow screens). A day with orders opens that day on the Dasbor. */
export function Calendar({ month, points, onMonth, onDay }: { month: YearMonth; points: SeriesPoint[]; onMonth: (m: YearMonth) => void; onDay: (key: string) => void }) {
  const t = useT().commission
  const lang = useLang()
  const { blanks, days } = useMemo(() => monthCells(month.year, month.month), [month.year, month.month])
  const by = useMemo(() => new Map(points.map((p) => [p.key, p])), [points])
  const stats = monthStats(points)
  const best = bestDay(points)?.key
  const max = Math.max(0, ...points.map((p) => p.commission))
  const today = dayKey(new Date())
  const title = fmtDate(new Date(month.year, month.month, 1), { month: 'long', year: 'numeric' }, lang)
  const weekdays = Array.from({ length: 7 }, (_, i) => fmtDate(new Date(2026, 11, 7 + i), { weekday: 'short' }, lang)) // 7 Dec 2026 is a Monday
  const dayNum = (k: string) => Number(k.slice(8))
  const dayText = (k: string) => fmtDate(new Date(`${k}T00:00:00`), { weekday: 'long', day: 'numeric', month: 'long' }, lang)
  const num = (n: number) => fmtNumber(Math.round(n), undefined, lang)
  const rp = (n: number) => `Rp${fmtNumber(Math.round(n), undefined, lang)}`
  const width = (p: SeriesPoint) => `${max > 0 ? Math.max(3, (p.commission / max) * 100) : 0}%`
  const aria = (k: string, p: SeriesPoint) => `${dayText(k)}: ${t.tiles.commission} ${rp(p.commission)}, ${t.calendar.orders(num(p.orders))}. ${t.calendar.open(dayText(k))}`
  const listDays = days.filter((k) => (by.get(k)?.orders ?? 0) > 0 || k === today).reverse()

  return (
    <section className="min-w-0 rounded-xl border bg-card p-4 sm:p-5">
      <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-center gap-0.5">
          <button type="button" aria-label={t.calendar.prev} onClick={() => onMonth(shiftMonth(month, -1))} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-foreground/8">
            <ChevronLeft className="size-4" />
          </button>
          <b className="min-w-36 text-center text-[17px] font-semibold capitalize">{title}</b>
          <button type="button" aria-label={t.calendar.next} onClick={() => onMonth(shiftMonth(month, 1))} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-foreground/8">
            <ChevronRight className="size-4" />
          </button>
        </div>
        <dl className="ml-auto flex gap-6 tabular-nums sm:gap-7">
          {[
            [t.tiles.commission, rpShort(stats.commission, lang)],
            [t.tiles.orders, num(stats.orders)],
            [t.calendar.perDay, rpShort(stats.perDay, lang)],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="text-[19px] font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      {stats.orders === 0 && <p className="py-10 text-center text-sm text-muted-foreground">{t.calendar.empty}</p>}

      {stats.orders > 0 && (
        <>
          {/* grid: 820px and up */}
          <div className="max-[819px]:hidden">
            <div className="mb-1.5 grid grid-cols-7 gap-1.5">
              {weekdays.map((w) => (
                <span key={w} className="pl-2.5 text-[11.5px] capitalize text-muted-foreground">{w}</span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1.5 tabular-nums">
              {Array.from({ length: blanks }, (_, i) => <div key={`b${i}`} />)}
              {days.map((k, i) => {
                const p = by.get(k)
                const isToday = k === today
                const right = (blanks + i) % 7 >= 4 // keep the tooltip inside the card
                if (!p || p.orders === 0) {
                  return (
                    <div key={k} className={cn('flex min-h-[5.75rem] flex-col rounded-xl px-2.5 pb-2.5 pt-2', isToday && 'ring-1 ring-inset ring-primary')}>
                      <span className={cn('text-[12.5px] text-muted-foreground/70', isToday && 'text-primary')}>{dayNum(k)}</span>
                    </div>
                  )
                }
                return (
                  <button
                    key={k}
                    type="button"
                    aria-label={aria(k, p)}
                    onClick={() => onDay(k)}
                    className={cn('group relative flex min-h-[5.75rem] min-w-0 flex-col rounded-xl bg-muted px-2.5 pb-2.5 pt-2 text-left transition-colors hover:bg-foreground/10', isToday && 'ring-1 ring-inset ring-primary')}
                  >
                    <span className={cn('flex items-center gap-1.5 text-[12.5px] text-muted-foreground', isToday && 'text-primary')}>
                      {dayNum(k)}
                      {k === best && <i className="size-1.5 rounded-full" style={{ background: 'var(--chart-shopee)' }} title={t.calendar.best} />}
                    </span>
                    <span className="mt-auto truncate text-[17px] font-semibold">{rpShort(p.commission, lang)}</span>
                    <span className="truncate text-xs text-muted-foreground">{t.calendar.orders(num(p.orders))}</span>
                    <span className={cn(BAR, 'mt-2 block')}>
                      <i className="block h-full rounded-full" style={{ width: width(p), background: 'var(--chart-shopee)' }} />
                    </span>
                    <span
                      role="presentation"
                      className={cn('pointer-events-none absolute top-full z-20 mt-1 hidden min-w-48 rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-m1 group-hover:block group-focus-visible:block', right ? 'right-0' : 'left-0')}
                    >
                      <b className="mb-1 block text-[12.5px] capitalize">{dayText(k)}</b>
                      {[
                        [t.tiles.commission, rp(p.commission)],
                        [t.tiles.sales, rp(p.sales)],
                        [t.tiles.rate, p.sales ? pctText((p.commission / p.sales) * 100, lang) : '–'],
                        [t.tiles.orders, num(p.orders)],
                      ].map(([a, b]) => (
                        <span key={a} className="flex justify-between gap-4">
                          <span className="text-muted-foreground">{a}</span>
                          <span>{b}</span>
                        </span>
                      ))}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* list: narrow screens, newest day first */}
          <ul className="grid gap-1.5 tabular-nums min-[820px]:hidden">
            {listDays.map((k) => {
              const p = by.get(k)
              const isToday = k === today
              const inner = (
                <>
                  <span className="w-14 shrink-0">
                    <span className={cn('block text-base font-semibold leading-tight', isToday && 'text-primary')}>{dayNum(k)}</span>
                    <span className="block text-[11px] capitalize text-muted-foreground">{fmtDate(new Date(`${k}T00:00:00`), { weekday: 'short' }, lang)}</span>
                  </span>
                  {p ? (
                    <>
                      <span className={cn(BAR, 'block min-w-0 flex-1')}>
                        <i className="block h-full rounded-full" style={{ width: width(p), background: 'var(--chart-shopee)' }} />
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="flex items-center justify-end gap-1.5 font-semibold">
                          {k === best && <i className="size-1.5 rounded-full" style={{ background: 'var(--chart-shopee)' }} />}
                          {rpShort(p.commission, lang)}
                        </span>
                        <span className="block text-xs text-muted-foreground">{t.calendar.orders(num(p.orders))}</span>
                      </span>
                    </>
                  ) : (
                    <span className="flex-1" />
                  )}
                </>
              )
              const cls = cn('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left', p ? 'bg-muted' : '', isToday && 'ring-1 ring-inset ring-primary')
              return (
                <li key={k}>
                  {p ? (
                    <button type="button" aria-label={aria(k, p)} onClick={() => onDay(k)} className={cls}>{inner}</button>
                  ) : (
                    <div className={cls}>{inner}</div>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
