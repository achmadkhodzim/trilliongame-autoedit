import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { useMemo, useState } from 'react'
import { SortHead } from '@/components/SortHead'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { sortRows, type SeriesPoint } from '@/lib/commission'
import { fmtNumber, useLang, useT } from '@/lib/i18n'
import type { SortDir } from '@/lib/productTable'
import { cn } from '@/lib/utils'
import { T_CELL, T_HEAD, T_NUM, T_ROW, T_WRAP } from './tableStyle'

type Key = 'key' | 'orders' | 'commission' | 'items_sold' | 'sales' | 'new_buyers'
const SIZES = [10, 20, 50]
const dmy = (k: string) => `${k.slice(8, 10)}-${k.slice(5, 7)}-${k.slice(0, 4)}`

/** "Performa harian": one row per day of the period with every tile's number in full, sortable, 10 a page,
 *  and a CSV of the whole period. Only for a range of days (one day has nothing to list). */
export function DailyTable({ points }: { points: SeriesPoint[] }) {
  const c = useT().commission
  const t = c.daily
  const lang = useLang()
  const [sort, setSort] = useState<{ key: Key; dir: SortDir }>({ key: 'key', dir: 'desc' })
  const [size, setSize] = useState(10)
  const [page, setPage] = useState(0)
  const cols: { k: Key; label: string }[] = [
    { k: 'orders', label: c.tiles.orders },
    { k: 'commission', label: c.report.commission },
    { k: 'items_sold', label: c.report.sold },
    { k: 'sales', label: c.report.sales },
    { k: 'new_buyers', label: c.tiles.newBuyers },
  ]
  const rows = useMemo(() => sortRows(points, (p) => (sort.key === 'key' ? p.key : p[sort.key] ?? null), sort.dir), [points, sort])
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const at = Math.min(page, pages - 1)
  const shown = rows.slice(at * size, at * size + size)
  const onSort = (k: Key) => {
    setSort((cur) => (cur.key === k ? { key: k, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key: k, dir: 'desc' }))
    setPage(0)
  }
  const cell = (v: number | undefined) => (v == null ? '–' : fmtNumber(v, undefined, lang))

  const exportCsv = () => {
    const head = [t.colDate, ...cols.map((x) => x.label)]
    const body = [...points].sort((a, b) => a.key.localeCompare(b.key)).map((p) => [dmy(p.key), ...cols.map((x) => String(p[x.k as Exclude<Key, 'key'>] ?? ''))])
    const csv = [head, ...body].map((r) => r.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }))
    a.download = `performa-harian_${points[0]?.key ?? ''}_${points[points.length - 1]?.key ?? ''}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <section className="grid min-w-0 gap-3 rounded-xl border bg-card p-3.5" aria-label={t.title}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t.title}</h2>
        <Button variant="outline" size="sm" onClick={exportCsv}>
          <Download /> {t.export}
        </Button>
      </div>
      <div className={T_WRAP}>
        <table className="w-full min-w-[44rem] border-collapse text-sm">
          <thead className={T_HEAD}>
            <tr>
              <SortHead k="key" sort={sort} onSort={onSort} label={t.colDate} className="pl-3" />
              {cols.map((x) => <SortHead key={x.k} k={x.k} sort={sort} onSort={onSort} label={x.label} numeric className="pr-3" />)}
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.key} className={T_ROW}>
                <td className={cn(T_CELL, 'tabular-nums whitespace-nowrap')}>{dmy(p.key)}</td>
                {cols.map((x) => <td key={x.k} className={T_NUM}>{cell(p[x.k as Exclude<Key, 'key'>])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3 text-sm">
        <Button variant="ghost" size="icon" aria-label={t.prev} disabled={at === 0} onClick={() => setPage(at - 1)}><ChevronLeft /></Button>
        {pages > 7 ? (
          <span className="tabular-nums text-muted-foreground">{at + 1} / {pages}</span>
        ) : (
        <span className="flex gap-1">
          {Array.from({ length: pages }, (_, i) => (
            <button
              key={i}
              type="button"
              aria-label={t.page(i + 1)}
              aria-current={i === at ? 'page' : undefined}
              onClick={() => setPage(i)}
              className={cn('size-8 rounded-md tabular-nums text-muted-foreground hover:bg-foreground/8', i === at && 'bg-primary/15 font-semibold text-foreground')}
            >
              {i + 1}
            </button>
          ))}
        </span>
        )}
        <Button variant="ghost" size="icon" aria-label={t.next} disabled={at >= pages - 1} onClick={() => setPage(at + 1)}><ChevronRight /></Button>
        <Select value={String(size)} onValueChange={(v) => (setSize(Number(v)), setPage(0))}>
          <SelectTrigger className="h-8 w-auto gap-2" aria-label={t.perPageLabel}><SelectValue /></SelectTrigger>
          <SelectContent>
            {SIZES.map((n) => <SelectItem key={n} value={String(n)}>{t.perPage(n)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
    </section>
  )
}
