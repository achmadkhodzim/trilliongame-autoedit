import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { helperGap, pctTier, ratePct, productLink, rpShort, storeProducts, type CommissionSummary, type ProductRow } from '@/lib/commission'
import { fmtNumber, useLang, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ChartCard } from './ChartCard'
import { PCT_TIER } from '@/components/PctBadge'

const PANEL_ROWS = 8

/** "Di aplikasi": the matched product with its video counts, or the button that queues it for Products. */
export function AppCell({ row }: { row: ProductRow }) {
  const t = useT().commission.table
  const lang = useLang()
  const qc = useQueryClient()
  const add = useMutation({
    mutationFn: () => api.post('/api/product-imports', { urls: [productLink(row)] }),
    onSuccess: () => {
      toast.success(t.added)
      qc.invalidateQueries({ queryKey: ['product-imports'] })
    },
    onError: (e) => toast.error(e instanceof Error && e.message ? e.message : t.addFail),
  })
  if (row.app) {
    const gap = helperGap(row.app, row.pct)
    return (
      <span className="inline-flex flex-wrap items-center justify-end gap-1">
        <Link to={`/products/${row.app.product_id}`} title={t.inAppTitle(row.app.name)} className="rounded-md bg-ok/15 px-1.5 py-px text-[11px] text-ok hover:bg-ok/25">
          {t.inApp(row.app.videos, row.app.posted)}
        </Link>
        {gap != null && (
          <span title={t.helperGapTitle(t.account, ratePct(gap, lang))} className="rounded-md bg-warn/15 px-1.5 py-px text-[11px] text-warn">
            {t.helperGap(t.account, ratePct(gap, lang))}
          </span>
        )}
      </span>
    )
  }
  return (
    <Button variant="outline" size="xs" className="border-dashed" disabled={add.isPending || add.isSuccess} onClick={() => add.mutate()}>
      {add.isPending ? t.adding : add.isSuccess ? t.added : t.addToProducts}
    </Button>
  )
}

/** Name with the Shopee link, and the store under it when asked. */
export function ProductName({ row, withStore }: { row: ProductRow; withStore?: boolean }) {
  const t = useT().commission.table
  return (
    <div className="min-w-0 max-w-[22rem] text-left">
      <div className="flex items-center gap-1">
        <span className="truncate" title={row.name}>{row.name}</span>
        <a href={productLink(row)} target="_blank" rel="noreferrer" aria-label={t.shopeeLink} title={t.shopeeLink} className="shrink-0 text-muted-foreground hover:text-foreground">
          <ExternalLink className="size-3" />
        </a>
      </div>
      {row.l2 && !withStore && <div className="truncate text-xs text-muted-foreground">{row.l2}</div>}
      {withStore && <div className="truncate text-xs text-muted-foreground">{row.store}</div>}
    </div>
  )
}

export function PctCell({ row }: { row: ProductRow }) {
  const t = useT().commission.table
  const lang = useLang()
  return (
    <div>
      <span className={cn('inline-block rounded-md px-1.5 py-0.5 font-medium', PCT_TIER[pctTier(row.pct)])}>{ratePct(row.pct, lang)}</span>
      {row.pct_lo !== row.pct_hi && (
        <div className="text-xs text-muted-foreground" title={t.pctRange(ratePct(row.pct_lo, lang), ratePct(row.pct_hi, lang))}>
          {ratePct(row.pct_lo, lang)}–{ratePct(row.pct_hi, lang)}
        </div>
      )}
    </div>
  )
}

const TH = 'px-2 py-2 text-right font-medium whitespace-nowrap'
const TD = 'px-2 py-2 text-right tabular-nums whitespace-nowrap align-top'

/** One store's products: the panel and the expanded Toko row share it. `limit` cuts the list with a "+ n more" button;
 *  the whole list then scrolls in a box of its own. */
export function StoreProductsTable({ rows, matched, limit }: { rows: ProductRow[]; matched: boolean; limit?: number }) {
  const t = useT().commission
  const lang = useLang()
  const [all, setAll] = useState(false)
  const shown = limit && !all ? rows.slice(0, limit) : rows
  const more = rows.length - shown.length
  return (
    // opened in full, the list scrolls inside its own box (header stays put) instead of stretching the page
    <div className={cn('overflow-x-auto', all && 'max-h-[26rem] overflow-y-auto overscroll-contain rounded-md border')}>
      <table className="w-full min-w-[34rem] border-collapse text-sm">
        <thead className={cn(all && '[&_th]:sticky [&_th]:top-0 [&_th]:z-[1] [&_th]:bg-card')}>
          <tr className="border-b text-xs text-muted-foreground">
            <th scope="col" className={cn(TH, 'text-left')}>{t.table.colProduct}</th>
            <th scope="col" className={TH}>{t.table.colPct}</th>
            <th scope="col" className={TH}>{t.table.colSold}</th>
            <th scope="col" className={TH}>{t.table.colSales}</th>
            <th scope="col" className={TH}>{t.table.colCommission}</th>
            <th scope="col" className={TH}>{t.table.colCancel}</th>
            {matched && <th scope="col" className={TH}>{t.table.colApp}</th>}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.item_id} className="even:bg-foreground/[0.04] hover:bg-foreground/[0.08]">
              <td className="px-2 py-2 align-top"><ProductName row={r} /></td>
              <td className={TD}><PctCell row={r} /></td>
              <td className={TD}>{fmtNumber(r.sold)}</td>
              <td className={TD}>{rpShort(r.sales, lang)}</td>
              <td className={TD}>{rpShort(r.commission, lang)}</td>
              <td className={TD}>{fmtNumber(r.cancelled)}</td>
              {matched && <td className={TD}><AppCell row={r} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
      {more > 0 && (
        <button type="button" onClick={() => setAll(true)} className="mt-2 px-2 text-xs text-muted-foreground hover:text-foreground">
          {t.charts.moreProducts(more)}
        </button>
      )}
    </div>
  )
}

/** The products of one store, beside "Top stores". The store is the tapped one, else the filter's, else the top one. */
export function StorePanel({ summary, picked, filterStore, onFilter }: { summary: CommissionSummary; picked?: string; filterStore?: string; onFilter: (shopId: string | null) => void }) {
  const t = useT().commission.charts
  const lang = useLang()
  const find = (id?: string) => (id ? summary.stores.find((s) => s.shop_id === id) : undefined)
  const store = find(picked) ?? find(filterStore) ?? summary.stores[0]
  if (!store) return null
  const rows = storeProducts(summary.products, store.shop_id)
  const filtered = filterStore === store.shop_id
  return (
    <ChartCard
      title={t.storeProductsTitle(store.name)}
      sub={t.storeProductsSub(store.products, rpShort(store.commission, lang))}
      right={
        <button
          type="button"
          aria-pressed={filtered}
          onClick={() => onFilter(filtered ? null : store.shop_id)}
          className={cn('rounded-full border px-3 py-1 text-sm text-muted-foreground transition-colors hover:bg-foreground/8', filtered && 'border-transparent bg-secondary font-medium text-secondary-foreground hover:bg-secondary')}
        >
          {filtered ? t.filterToStoreOn : t.filterToStore}
        </button>
      }
    >
      <StoreProductsTable key={store.shop_id} rows={rows} matched={summary.source.matched} limit={PANEL_ROWS} />
    </ChartCard>
  )
}
