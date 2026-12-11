import { ChevronRight, Search, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Thumb } from '@/components/common'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Product } from '@/lib/api'
import { fmtDate, useT } from '@/lib/i18n'
import { filterSellers, PRODUCTS_SHOWN, SELLERS_SHOWN, sellerRows, sortSellers, useSellerCounts, type SellerChip, type SellerRow, type SellerSort } from '@/lib/sellers'
import { cn } from '@/lib/utils'
import { LinkSummary } from './LinkSummary'
import { photoUrl, productLabel } from './ProductParts'

const SORTS: SellerSort[] = ['videos', 'links', 'products', 'last_used', 'name']

/** The Products page's Sellers view: one row per seller; open it for its products, open a product for its links. */
export function SellersView({ products }: { products: Product[] }) {
  const t = useT()
  const x = t.products.sellers
  const { counts, isLoading, isError } = useSellerCounts()
  const state: CountState = isError ? 'error' : isLoading ? 'loading' : 'ready'
  const [q, setQ] = useState('')
  const [chips, setChips] = useState<SellerChip[]>([])
  const [sort, setSort] = useState<SellerSort>('videos')
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const effSort: SellerSort = state !== 'ready' && (sort === 'videos' || sort === 'last_used') ? 'name' : sort // the counts decide those two: by name until they arrive, so rows don't jump
  const rows = useMemo(() => sortSellers(filterSellers(sellerRows(products, counts), q, chips), effSort), [products, counts, q, chips, effSort])
  const shown = all ? rows : rows.slice(0, SELLERS_SHOWN)
  const toggleChip = (c: SellerChip) => setChips((cs) => (cs.includes(c) ? cs.filter((y) => y !== c) : [...cs, c]))
  const chipBtn = (c: SellerChip, label: string) => {
    const on = chips.includes(c)
    return (
      <button
        key={c}
        type="button"
        aria-pressed={on}
        onClick={() => toggleChip(c)}
        className={cn('h-11 rounded-full border border-input px-3.5 text-sm font-medium transition-colors hover:bg-foreground/8 sm:h-9', on && 'bg-secondary text-secondary-foreground hover:bg-secondary')}
      >
        {label}
      </button>
    )
  }
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={x.search} aria-label={x.search} className="h-11 rounded-full pr-10 pl-9 sm:h-10" />
          {q && (
            <button className="absolute top-1/2 right-1 flex size-11 -translate-y-1/2 sm:size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/8 hover:text-foreground" onClick={() => setQ('')} aria-label={t.products.clear}>
              <X className="size-4" />
            </button>
          )}
        </div>
        {chipBtn('official', x.chipOfficial)}
        {chipBtn('unused', x.chipUnused)}
        <Select value={sort} onValueChange={(v) => setSort(v as SellerSort)}>
          <SelectTrigger className="h-11 w-48 sm:ml-auto md:h-9" aria-label={x.sortLabel}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((s) => (
              <SelectItem key={s} value={s}>{x.sort[s]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {state !== 'ready' && <p className="text-xs text-muted-foreground">{state === 'loading' ? x.loadingCounts : x.countsFailed}</p>}
      {rows.length === 0 ? (
        <p className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{x.none}</p>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <div className="hidden grid-cols-[minmax(0,1fr)_5rem_5rem_5rem_7rem] gap-3 border-b px-3 py-2 text-xs font-medium text-muted-foreground md:grid">
            <span>{x.cols.seller}</span>
            <span className="text-right">{x.cols.products}</span>
            <span className="text-right">{x.cols.links}</span>
            <span className="text-right">{x.cols.videos}</span>
            <span>{x.cols.lastUsed}</span>
          </div>
          {shown.map((r) => (
            <SellerItem key={r.key} row={r} state={state} open={open === r.key} onToggle={() => setOpen(open === r.key ? null : r.key)} />
          ))}
          {!all && rows.length > SELLERS_SHOWN && (
            <button className="h-11 w-full border-t text-sm font-medium text-primary hover:bg-foreground/8" onClick={() => setAll(true)}>
              {x.showAllN(rows.length)}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

type CountState = 'ready' | 'loading' | 'error'

/** What to show for a number the server counts: the value, or a placeholder while loading ("…") or on error ("–"). */
function counted(state: CountState, value: string): string {
  return state === 'loading' ? '…' : state === 'error' ? '–' : value
}

function lastUsed(ts: number | null, never: string) {
  return ts ? fmtDate(ts, { day: 'numeric', month: 'short', year: 'numeric' }) : never
}

function SellerItem({ row: r, state, open, onToggle }: { row: SellerRow; state: CountState; open: boolean; onToggle: () => void }) {
  const t = useT()
  const x = t.products.sellers
  const [all, setAll] = useState(false)
  const [openProduct, setOpenProduct] = useState<string | null>(null)
  const name = r.key.endsWith(':none') ? x.unknown : r.name // no name and no shop id: the key suffix is not a name
  const last = counted(state, lastUsed(r.lastPost, x.never))
  const vids = counted(state, String(r.videos))
  const prods = all ? r.products : r.products.slice(0, PRODUCTS_SHOWN)
  return (
    <div className="border-b last:border-b-0">
      <button type="button" aria-expanded={open} onClick={onToggle} className="grid min-h-11 w-full gap-0.5 px-3 py-2.5 text-left hover:bg-foreground/8 md:grid-cols-[minmax(0,1fr)_5rem_5rem_5rem_7rem] md:items-center md:gap-3">
        <span className="flex min-w-0 items-center gap-1.5">
          <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
          <span className="min-w-0">
            <span className="line-clamp-2 leading-snug font-medium">{name}</span>
            {r.location && <span className="block truncate text-xs text-muted-foreground">{r.location}</span>}
          </span>
        </span>
        <span className="pl-5.5 text-xs text-muted-foreground md:hidden">
          {[x.nProducts(r.products.length), x.nLinks(r.links), state === 'ready' ? x.nPosted(r.videos) : `${x.cols.videos} ${vids}`, last].join(' · ')}
        </span>
        <span className="hidden text-right text-sm tabular-nums md:block">{r.products.length}</span>
        <span className="hidden text-right text-sm tabular-nums md:block">{r.links}</span>
        <span className="hidden text-right text-sm tabular-nums md:block">{vids}</span>
        <span className="hidden text-sm md:block">{last}</span>
      </button>
      {open && (
        <div className="grid gap-1 border-t bg-muted/30 px-3 py-2">
          {prods.map((sp) => {
            const on = openProduct === sp.product.id
            const pname = productLabel(sp.product, t)
            return (
              <div key={sp.product.id} className="rounded-lg">
                <div className="flex items-center gap-2.5">
                  <Thumb src={photoUrl(sp.product)} className="aspect-square size-11 shrink-0 rounded-md" />
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <Link to={`/products/${encodeURIComponent(sp.product.id)}`} className="line-clamp-2 flex min-h-11 items-center leading-snug font-medium hover:underline" title={t.products.openDetail(pname)}>
                      {pname}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {[x.nLinks(sp.activeLinks), state === 'ready' ? x.nPosted(sp.videos) : `${x.cols.videos} ${counted(state, '')}`, counted(state, lastUsed(sp.lastPost, x.never))].join(' · ')}
                    </span>
                  </div>
                  <button type="button" aria-expanded={on} aria-label={x.nLinks(sp.links.length)} onClick={() => setOpenProduct(on ? null : sp.product.id)} className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/8">
                    <ChevronRight className={cn('size-4 transition-transform', on && 'rotate-90')} />
                  </button>
                </div>
                {on && (
                  <div className="grid gap-2 py-2 pl-3 sm:pl-12">
                    {sp.links.map((l) => (
                      <LinkSummary key={l.id} link={l} product={sp.product} />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
          {!all && r.products.length > PRODUCTS_SHOWN && (
            <button className="h-11 text-sm font-medium text-primary hover:underline" onClick={() => setAll(true)}>
              {x.showAllN(r.products.length)}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
