import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { MAX_SPAN_DAYS, monthSpan, PERIOD_PRESETS, periodDays, shiftMonth, spanMonth, spanWindow, type Period, type YearMonth } from '@/lib/commission'
import { dayKey } from '@/lib/dateRange'
import { fmtDate, useLang, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** 2026-12-13 as Shopee writes it: 13-12-2026. */
const dmy = (k: string) => `${k.slice(8, 10)}-${k.slice(5, 7)}-${k.slice(0, 4)}`
const monthOf = (k: string): YearMonth => ({ year: +k.slice(0, 4), month: +k.slice(5, 7) - 1 })

const NAV = 'flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/8 hover:text-foreground disabled:pointer-events-none disabled:opacity-30'

/** The Komisi period, Shopee style: presets on the left, two months side by side (one on phones). The first
 *  tap on a day starts the span, the second ends it; days after the file's last day can't be picked. */
export function PeriodPicker({ value, onChange, lastDay, firstDay }: { value: Period; onChange: (p: Period) => void; lastDay: string; firstDay?: string }) {
  const t = useT().commission.period
  const lang = useLang()
  const days = periodDays(value, lastDay) ?? { start: firstDay ?? lastDay, end: lastDay }
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<YearMonth>(() => monthOf(days.end)) // the right-hand month
  const [first, setFirst] = useState<string | null>(null) // the first tapped day, waiting for the second
  const [hover, setHover] = useState<string | null>(null)
  const picked = value.preset === 'custom' ? spanMonth(days, lastDay) : null // the month the period is, if it is one
  const [mode, setMode] = useState<'day' | 'month'>('day')
  const [year, setYear] = useState(() => +days.end.slice(0, 4))

  const openChange = (o: boolean) => {
    setOpen(o)
    setFirst(null)
    setHover(null)
    if (o) {
      setView(monthOf(days.end))
      setYear(+days.end.slice(0, 4))
      setMode(picked ? 'month' : 'day')
    }
  }
  const choose = (p: Period) => {
    onChange(p)
    openChange(false)
  }
  const tap = (k: string) => {
    if (!first) return setFirst(k)
    choose({ preset: 'custom', start: first, end: k })
  }

  // the span drawn: the picked one, or while picking, from the first tap to the hovered day
  const [a, b] = first ? [first, hover ?? first].sort() : [days.start, days.end]
  const oneDay = days.start === days.end
  const shown = oneDay ? dmy(days.start) : `${dmy(days.start)} ~ ${dmy(days.end)}`
  const head = first ? `${dmy(first)} ~ ${t.pickEnd(MAX_SPAN_DAYS)}` : shown
  const win = first ? spanWindow(first, lastDay) : null

  const month = (m: YearMonth, nav: 'left' | 'right') => {
    const lead = new Date(m.year, m.month, 1).getDay() // Sunday first, like Shopee
    const count = new Date(m.year, m.month + 1, 0).getDate()
    const keys = Array.from({ length: count }, (_, i) => dayKey(new Date(m.year, m.month, i + 1)))
    const weekdays = Array.from({ length: 7 }, (_, i) => fmtDate(new Date(2026, 11, 6 + i), { weekday: 'short' }, lang)) // 6 Dec 2026 is a Sunday
    const back = (
      <>
        <button type="button" className={NAV} aria-label={t.prevYear} onClick={() => setView(shiftMonth(view, -12))}><ChevronsLeft className="size-4" /></button>
        <button type="button" className={NAV} aria-label={t.prevMonth} onClick={() => setView(shiftMonth(view, -1))}><ChevronLeft className="size-4" /></button>
      </>
    )
    const fwd = (
      <>
        <button type="button" className={NAV} aria-label={t.nextMonth} onClick={() => setView(shiftMonth(view, 1))}><ChevronRight className="size-4" /></button>
        <button type="button" className={NAV} aria-label={t.nextYear} onClick={() => setView(shiftMonth(view, 12))}><ChevronsRight className="size-4" /></button>
      </>
    )
    return (
      <div className={cn('grid content-start gap-1', nav === 'left' && 'hidden md:grid')}>
        <div className="flex h-8 items-center">
          <div className="flex w-16">{nav === 'left' ? back : <span className="flex md:hidden">{back}</span>}</div>
          <p className="flex-1 text-center text-sm font-semibold">{fmtDate(new Date(m.year, m.month, 1), { month: 'short', year: 'numeric' }, lang)}</p>
          <div className="flex w-16 justify-end">{nav === 'right' && fwd}</div>
        </div>
        <div className="grid grid-cols-7 text-center text-xs text-muted-foreground">
          {weekdays.map((w) => <span key={w} className="py-1">{w}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-y-1" onMouseLeave={() => setHover(null)}>
          {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
          {keys.map((k) => {
            const late = k > lastDay || (!!win && (k < win.min || k > win.max))
            const end = k === a || k === b
            const inside = k > a && k < b
            return (
              <button
                key={k}
                type="button"
                disabled={late}
                aria-pressed={end}
                aria-label={fmtDate(new Date(`${k}T00:00:00`), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, lang)}
                onClick={() => tap(k)}
                onMouseEnter={() => setHover(k)}
                className={cn(
                  'h-8 text-sm tabular-nums',
                  late ? 'cursor-not-allowed text-muted-foreground/40' : 'hover:bg-primary/20',
                  inside && 'bg-primary/15',
                  end && 'rounded-md bg-primary font-semibold text-primary-foreground hover:bg-primary',
                  !end && !inside && 'rounded-md',
                  k === lastDay && !end && 'ring-1 ring-inset ring-border',
                )}
              >
                {+k.slice(8)}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  const months = (
    <div className="grid w-64 content-start gap-2">
      <div className="flex h-8 items-center">
        <button type="button" className={NAV} aria-label={t.prevYear} onClick={() => setYear(year - 1)}><ChevronsLeft className="size-4" /></button>
        <p className="flex-1 text-center text-sm font-semibold tabular-nums">{year}</p>
        <button type="button" className={NAV} aria-label={t.nextYear} disabled={year >= +lastDay.slice(0, 4)} onClick={() => setYear(year + 1)}><ChevronsRight className="size-4" /></button>
      </div>
      <div className="grid grid-cols-3 gap-x-2 gap-y-3 pt-1">
        {Array.from({ length: 12 }, (_, i) => {
          const span = monthSpan({ year, month: i }, lastDay)
          const on = !!picked && picked.year === year && picked.month === i
          const name = fmtDate(new Date(year, i, 1), { month: 'short' }, lang)
          return (
            <button
              key={i}
              type="button"
              disabled={!span}
              aria-pressed={on}
              aria-label={fmtDate(new Date(year, i, 1), { month: 'long', year: 'numeric' }, lang)}
              onClick={() => span && choose({ preset: 'custom', ...span })}
              className={cn(
                'h-9 rounded-md text-sm',
                !span ? 'cursor-not-allowed text-muted-foreground/40' : 'hover:bg-primary/20',
                on && 'bg-primary font-semibold text-primary-foreground hover:bg-primary',
              )}
            >
              {name}
            </button>
          )
        })}
      </div>
    </div>
  )

  return (
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`${t.aria}: ${shown}`} className="flex h-9 items-center gap-3 rounded-md border bg-background px-3 text-sm tabular-nums hover:bg-foreground/5">
          <span>{dmy(days.start)}</span>
          {!oneDay && (
            <>
              <span className="text-muted-foreground">~</span>
              <span>{dmy(days.end)}</span>
            </>
          )}
          <CalendarDays className="size-4 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-auto max-w-[calc(100vw-1rem)] flex-col p-0 sm:flex-row">
        <div className="flex flex-wrap gap-1 border-b p-2 sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0">
          {PERIOD_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={value.preset === p}
              onClick={() => choose({ preset: p })}
              className={cn('rounded-md px-3 py-1.5 text-left text-sm whitespace-nowrap hover:bg-foreground/8', value.preset === p && mode === 'day' ? 'bg-primary/15 font-medium text-foreground' : 'text-muted-foreground')}
            >
              {t.presets[p]}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={mode === 'month'}
            onClick={() => setMode(mode === 'month' ? 'day' : 'month')}
            className={cn('rounded-md px-3 py-1.5 text-left text-sm whitespace-nowrap hover:bg-foreground/8 sm:mt-1 sm:border-t sm:pt-2', mode === 'month' || picked ? 'bg-primary/15 font-medium text-foreground' : 'text-muted-foreground')}
          >
            {t.byMonth}
          </button>
        </div>
        <div className="grid gap-2 p-3">
          <p className={cn('border-b pb-2 text-sm tabular-nums', first && 'text-muted-foreground')}>{head}</p>
          {mode === 'month' ? (
            months
          ) : (
            <div className="grid w-64 gap-5 md:w-auto md:grid-cols-[16rem_16rem]">
              {month(shiftMonth(view, -1), 'left')}
              {month(view, 'right')}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
