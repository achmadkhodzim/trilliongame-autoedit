import { ChevronRight } from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'
import { SortHead } from '@/components/SortHead'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { pctText, rpShort, searchProducts, searchStores, sortRows, storeProducts, type CommissionSummary, type ProductRow, type StoreRow } from '@/lib/commission'
import { fmtNumber, useLang, useT } from '@/lib/i18n'
import type { SortDir } from '@/lib/productTable'
import { cn } from '@/lib/utils'
import { AppCell, PctCell, ProductName, StoreProductsTable } from './StorePanel'

const PAGE = 25

type PKey = 'name' | 'pct' | 'sold' | 'sales' | 'commission' | 'rate' | 'cancel' | 'app'
type SKey = 'name' | 'type' | 'products' | 'sold' | 'sales' | 'commission' | 'rate' | 'cancel'
type Sort<K> = { key: K; dir: SortDir }

const PGET: Record<PKey, (r: ProductRow) => number | string | null> = {
  name: (r) => r.name,
  pct: (r) => r.pct,
  sold: (r) => r.sold,
  sales: (r) => r.sales,
  commission: (r) => r.commission,
  rate: (r) => r.rate,
  cancel: (r) => r.cancelled,
  app: (r) => r.app?.videos ?? null,
}
const SGET: Record<SKey, (r: StoreRow) => number | string> = {
  name: (r) => r.name,
  type: (r) => r.type,
  products: (r) => r.products,
  sold: (r) => r.sold,
  sales: (r) => r.sales,
  commission: (r) => r.commission,
  rate: (r) => r.rate,
  cancel: (r) => r.cancelled,
}
const TEXT_COLS = ['name', 'type']

/** Clicking a column sorts it (text a to z, numbers high to low first); clicking it again flips. */
function nextSort<K extends string>(cur: Sort<K>, key: K): Sort<K> {
  if (cur.key === key) return { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' }
  return { key, dir: TEXT_COLS.includes(key) ? 'asc' : 'desc' }
}

const TD = 'px-2 py-2 text-right tabular-nums whitespace-nowrap align-top'

/** The Produk / Toko tables at the bottom of the page: search, sortable columns, 25 rows then "show all". */
export function CommissionTables({ summary }: { summary: CommissionSummary }) {
  const t = useT().commission
  const lang = useLang()
  const matched = summary.source.matched
  const [tab, setTab] = useState<'products' | 'stores'>('products')
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const [psort, setPsort] = useState<Sort<PKey>>({ key: 'commission', dir: 'desc' })
  const [ssort, setSsort] = useState<Sort<SKey>>({ key: 'commission', dir: 'desc' })
  const [open, setOpen] = useState<Set<string>>(new Set())

  const prows = useMemo(() => sortRows(searchProducts(summary.products, q), PGET[psort.key], psort.dir), [summary.products, q, psort])
  const srows = useMemo(() => sortRows(searchStores(summary.stores, q), SGET[ssort.key], ssort.dir), [summary.stores, q, ssort])
  const total = tab === 'products' ? prows.length : srows.length
  const showCount = all ? total : PAGE
  const toggle = (id: string) => setOpen((cur) => {
    const n = new Set(cur)
    if (!n.delete(id)) n.add(id)
    return n
  })
  const switchTab = (v: 'products' | 'stores') => {
    setTab(v)
    setAll(false)
  }
  const sortP = (k: PKey) => (setPsort((c) => nextSort(c, k)), setAll(false))
  const sortS = (k: SKey) => (setSsort((c) => nextSort(c, k)), setAll(false))
  const NUM = 'px-1'

  return (
    <section className="min-w-0 rounded-xl border bg-card p-3.5">
      <div role="tablist" className="-mx-3.5 mb-3 flex gap-1 border-b px-3.5">
        {(['products', 'stores'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => switchTab(k)}
            className={cn('-mb-px border-b-2 border-transparent px-2.5 py-2 text-sm font-medium text-muted-foreground hover:text-foreground', tab === k && 'border-primary text-foreground')}
          >
            {t.table[k]}
          </button>
        ))}
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Input value={q} onChange={(e) => (setQ(e.target.value), setAll(false))} placeholder={t.table.search} aria-label={t.table.searchLabel} className="h-9 max-w-64" />
        <span className="ml-auto text-xs text-muted-foreground">{t.table.count(total, tab)}</span>
      </div>

      {/* "Show all" scrolls inside the card (headers stay put) instead of stretching the page */}
      <div className={cn('overflow-x-auto', all && 'max-h-[36rem] overflow-y-auto overscroll-contain rounded-md border [&>table>thead_th]:sticky [&>table>thead_th]:top-0 [&>table>thead_th]:z-[1] [&>table>thead_th]:bg-card')}>
        {tab === 'products' ? (
          <table className="w-full min-w-[46rem] border-collapse text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <SortHead k="name" sort={psort} onSort={sortP} label={t.table.colProduct} />
                <SortHead k="pct" sort={psort} onSort={sortP} label={t.table.colPct} numeric className={NUM} />
                <SortHead k="sold" sort={psort} onSort={sortP} label={t.table.colSold} numeric className={NUM} />
                <SortHead k="sales" sort={psort} onSort={sortP} label={t.table.colSales} numeric className={NUM} />
                <SortHead k="commission" sort={psort} onSort={sortP} label={t.table.colCommission} numeric className={NUM} />
                <SortHead k="rate" sort={psort} onSort={sortP} label={t.table.colRate} numeric className={NUM} />
                <SortHead k="cancel" sort={psort} onSort={sortP} label={t.table.colCancel} numeric className={NUM} />
                {matched && <SortHead k="app" sort={psort} onSort={sortP} label={t.table.colApp} numeric className={NUM} />}
              </tr>
            </thead>
            <tbody>
              {prows.slice(0, showCount).map((r) => (
                <tr key={r.item_id} className="even:bg-foreground/[0.04] hover:bg-foreground/[0.08]">
                  <td className="px-2 py-2 align-top"><ProductName row={r} withStore /></td>
                  <td className={TD}><PctCell row={r} /></td>
                  <td className={TD}>{fmtNumber(r.sold)}</td>
                  <td className={TD}>{rpShort(r.sales, lang)}</td>
                  <td className={TD}>{rpShort(r.commission, lang)}</td>
                  <td className={TD}>{pctText(r.rate, lang)}</td>
                  <td className={TD}>{fmtNumber(r.cancelled)}</td>
                  {matched && <td className={TD}><AppCell row={r} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full min-w-[40rem] border-collapse text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <SortHead k="name" sort={ssort} onSort={sortS} label={t.table.colStore} />
                <SortHead k="type" sort={ssort} onSort={sortS} label={t.table.colType} />
                <SortHead k="products" sort={ssort} onSort={sortS} label={t.table.colProducts} numeric className={NUM} />
                <SortHead k="sold" sort={ssort} onSort={sortS} label={t.table.colSold} numeric className={NUM} />
                <SortHead k="sales" sort={ssort} onSort={sortS} label={t.table.colSales} numeric className={NUM} />
                <SortHead k="commission" sort={ssort} onSort={sortS} label={t.table.colCommission} numeric className={NUM} />
                <SortHead k="rate" sort={ssort} onSort={sortS} label={t.table.colRate} numeric className={NUM} />
                <SortHead k="cancel" sort={ssort} onSort={sortS} label={t.table.colCancel} numeric className={NUM} />
              </tr>
            </thead>
            <tbody>
              {srows.slice(0, showCount).map((s, i) => {
                const on = open.has(s.shop_id)
                return (
                  <Fragment key={s.shop_id}>
                    <tr className={cn('hover:bg-foreground/[0.08]', i % 2 === 1 && 'bg-foreground/[0.04]')}>
                      <td className="px-2 py-2 text-left align-top">
                        <button type="button" aria-expanded={on} aria-label={t.table.expand(s.name)} onClick={() => toggle(s.shop_id)} className="flex items-start gap-1 text-left">
                          <ChevronRight className={cn('mt-0.5 size-4 shrink-0 transition-transform', on && 'rotate-90')} />
                          <span className="break-words">{s.name}</span>
                        </button>
                      </td>
                      <td className="px-2 py-2 text-left align-top text-muted-foreground">{s.type}</td>
                      <td className={TD}>{s.products}</td>
                      <td className={TD}>{fmtNumber(s.sold)}</td>
                      <td className={TD}>{rpShort(s.sales, lang)}</td>
                      <td className={TD}>{rpShort(s.commission, lang)}</td>
                      <td className={TD}>{pctText(s.rate, lang)}</td>
                      <td className={TD}>{fmtNumber(s.cancelled)}</td>
                    </tr>
                    {on && (
                      <tr className="border-y bg-background/40">
                        <td colSpan={8} className="px-3 py-2">
                          <StoreProductsTable rows={storeProducts(summary.products, s.shop_id)} matched={matched} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
      {total === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t.table.emptyList}</p>}
      {total > PAGE && !all && (
        <div className="mt-3 text-center">
          <Button variant="outline" size="sm" onClick={() => setAll(true)}>
            {t.table.showAll} ({total})
          </Button>
        </div>
      )}
    </section>
  )
}
