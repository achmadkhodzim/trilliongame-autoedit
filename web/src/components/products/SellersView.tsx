import { ChevronDown, ExternalLink, Search, X } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Thumb } from '@/components/common'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Product } from '@/lib/api'
import { fmtDate, fmtNumber, useT } from '@/lib/i18n'
import { rp } from '@/lib/productTable'
import { filterSellers, opportunities, PRODUCTS_SHOWN, SELLERS_SHOWN, sellerRows, sellerTiles, sortSellers, useSellerCounts, type Money, type Range, type SellerChip, type SellerProduct, type SellerRow, type SellerSort } from '@/lib/sellers'
import { cn } from '@/lib/utils'
import { LinkSummary } from './LinkSummary'
import { photoUrl, productLabel } from './ProductParts'
import { PctBadge } from '@/components/PctBadge'

const SORTS: SellerSort[] = ['commission', 'sold', 'videos', 'unused', 'last_used', 'name']
const DASH = '–'
const AVATARS = ['bg-chart-1/25', 'bg-chart-2/25', 'bg-chart-3/25', 'bg-chart-4/25', 'bg-chart-5/25']

type CountState = 'ready' | 'loading' | 'error'

const compact = (n: number) => fmtNumber(n, { notation: 'compact', maximumFractionDigits: 1 })
const rpCompact = (n: number) => `Rp${compact(n)}`
const pctText = (r: Range | null) => (r ? `${fmtNumber(r.min, { maximumFractionDigits: 2 })}${r.max === r.min ? '' : `–${fmtNumber(r.max, { maximumFractionDigits: 2 })}`}%` : DASH)
const priceText = (r: Range | null) => (r ? rpCompact(r.min) + (r.max === r.min ? '' : `–${compact(r.max)}`) : DASH)
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)

/** What to show for a number the server counts: the value, or a placeholder while loading ("…") or on error ("–"). */
function counted(state: CountState, value: string): string {
  return state === 'loading' ? '…' : state === 'error' ? DASH : value
}

const shortDate = (ts: number | null) => (ts ? fmtDate(ts, { day: 'numeric', month: 'short' }) : null)

/** The Products page's Sellers view: tiles, opportunities, then a card per seller that opens to its products. */
export function SellersView({ products }: { products: Product[] }) {
  const t = useT()
  const x = t.products.sellers
  const { counts, isLoading, isError } = useSellerCounts()
  const state: CountState = isError ? 'error' : isLoading ? 'loading' : 'ready'
  const ready = state === 'ready'
  const [q, setQ] = useState('')
  const [chips, setChips] = useState<SellerChip[]>([])
  const [sort, setSort] = useState<SellerSort>('commission')
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const effSort: SellerSort = !ready && (sort === 'videos' || sort === 'last_used') ? 'name' : sort // the counts decide those two: by name until they arrive, so cards don't jump
  const effChips = ready ? chips : chips.filter((c) => c !== 'never') // "never used" waits for the counts
  const allRows = useMemo(() => sellerRows(products, counts), [products, counts])
  const tiles = useMemo(() => sellerTiles(allRows, ready), [allRows, ready])
  const opp = useMemo(() => opportunities(allRows, ready), [allRows, ready])
  const rows = useMemo(() => sortSellers(filterSellers(allRows, q, effChips), effSort), [allRows, q, effChips, effSort])
  const shown = all ? rows : rows.slice(0, SELLERS_SHOWN)
  const toggleChip = (c: SellerChip) => setChips((cs) => (cs.includes(c) ? cs.filter((y) => y !== c) : [...cs, c]))
  const nameOf = (r: SellerRow) => (r.key.endsWith(':none') ? x.unknown : r.name)
  const chipBtn = (c: SellerChip, label: string) => {
    const on = effChips.includes(c)
    const off = c === 'never' && !ready
    return (
      <button
        key={c}
        type="button"
        aria-pressed={on}
        disabled={off}
        onClick={() => toggleChip(c)}
        className={cn('h-11 rounded-full border border-input px-3.5 text-sm font-medium transition-colors hover:bg-foreground/8 disabled:opacity-50 sm:h-9', on && 'bg-secondary text-secondary-foreground hover:bg-secondary')}
      >
        {label}
      </button>
    )
  }
  const tile = (label: string, value: string, sub: string, tone?: string) => (
    <div className="min-w-0 rounded-xl border bg-card px-3 py-2.5">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={cn('mt-0.5 truncate text-xl font-bold tabular-nums', tone)}>{value}</div>
      <div className="truncate text-[11px] text-muted-foreground">{sub}</div>
    </div>
  )
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-2 @3xl/main:grid-cols-4">
        {tile(
          x.tileShops,
          String(tiles.shops),
          tiles.used === null || tiles.never === null ? counted(state, '') : x.tileUsedNever(fmtNumber(tiles.used), fmtNumber(tiles.never)),
        )}
        {tile(x.tileUnused, fmtNumber(tiles.unusedLinks), x.tileInShops(tiles.unusedShops), tiles.unusedLinks > 0 ? 'text-warn' : undefined)}
        {tile(x.tileTopCommission, tiles.topCommission ? rp(tiles.topCommission.value) : DASH, tiles.topCommission ? nameOf(tiles.topCommission.row) : DASH, tiles.topCommission ? 'text-ok' : undefined)}
        {tile(x.tileBestSeller, tiles.bestSeller ? `${compact(tiles.bestSeller.value)}${x.perMonth}` : DASH, tiles.bestSeller ? nameOf(tiles.bestSeller.row) : DASH)}
      </div>

      {opp.length > 0 && (
        <section aria-label={x.oppTitle} className="grid gap-1.5">
          <h3 className="text-xs font-semibold text-muted-foreground">{x.oppTitle}</h3>
          <div className="grid grid-cols-1 gap-2 @xl/main:grid-cols-2 @3xl/main:grid-cols-4">
            {opp.map((r) => (
              <button
                key={r.key}
                type="button"
                aria-label={x.oppOpen(nameOf(r))}
                onClick={() => {
                  setQ(r.name)
                  setChips([])
                  setOpen(r.key)
                }}
                className="min-h-11 min-w-0 rounded-xl border bg-card px-3 py-2.5 text-left transition-colors hover:bg-foreground/8"
              >
                <div className="truncate font-semibold">{nameOf(r)}</div>
                <div className="text-xs text-muted-foreground">{[x.nProducts(r.products.length), r.money.rating !== null ? `★${fmtNumber(r.money.rating, { maximumFractionDigits: 2 })}` : null].filter(Boolean).join(' · ')}</div>
                <div className="mt-1 truncate">
                  <b className="text-ok">{r.money.commission !== null ? rp(r.money.commission) : DASH}</b>{' '}
                  <span className="text-xs text-muted-foreground">
                    {x.perSale} · {pctText(r.money.commissionPct)}
                  </span>
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {x.soldMonth(r.money.sold !== null ? compact(r.money.sold) : DASH)} · {x.creatorsN(r.money.creators !== null ? compact(r.money.creators) : DASH)}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={x.search} aria-label={x.search} className="h-11 rounded-full pr-10 pl-9 sm:h-10" />
          {q && (
            <button className="absolute top-1/2 right-1 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:size-9" onClick={() => setQ('')} aria-label={t.products.clear}>
              <X className="size-4" />
            </button>
          )}
        </div>
        {chipBtn('official', x.chipOfficial)}
        {chipBtn('never', x.chipNever)}
        {chipBtn('unused', x.chipUnused)}
        <Select value={sort} onValueChange={(v) => setSort(v as SellerSort)}>
          <SelectTrigger className="w-full data-[size=default]:h-11 sm:ml-auto sm:w-64 md:data-[size=default]:h-9" aria-label={x.sortLabel}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((s) => (
              <SelectItem key={s} value={s}>{x.sort[s]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {!ready && <p className="text-xs text-muted-foreground">{state === 'loading' ? x.loadingCounts : x.countsFailed}</p>}
      {rows.length === 0 ? (
        <p className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{x.none}</p>
      ) : (
        <div className="grid gap-2">
          {shown.map((r) => (
            <SellerCard key={r.key} row={r} name={nameOf(r)} state={state} open={open === r.key} onToggle={() => setOpen(open === r.key ? null : r.key)} />
          ))}
          {!all && rows.length > SELLERS_SHOWN && (
            <button className="h-11 w-full rounded-xl border bg-card text-sm font-medium text-primary hover:bg-foreground/8" onClick={() => setAll(true)}>
              {x.showAllN(rows.length)}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function Metric({ label, value, sub, tone, bar }: { label: string; value: string; sub?: string; tone?: string; bar?: number | null }) {
  return (
    <div className="min-w-0 rounded-lg bg-muted/50 px-2.5 py-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={cn('mt-px text-sm font-bold break-words tabular-nums', tone)}>{value}</div>
      {bar != null ? (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border" role="presentation">
          <div className="h-full bg-brand" style={{ width: `${Math.round(bar * 100)}%` }} />
        </div>
      ) : (
        <div className="min-h-4 text-[11px] break-words text-muted-foreground">{sub}</div>
      )}
    </div>
  )
}

function SellerCard({ row: r, name, state, open, onToggle }: { row: SellerRow; name: string; state: CountState; open: boolean; onToggle: () => void }) {
  const t = useT()
  const x = t.products.sellers
  const [all, setAll] = useState(false)
  const [openProduct, setOpenProduct] = useState<string | null>(null) // one product's links at a time
  const m: Money = r.money
  const prods = all ? r.products : r.products.slice(0, PRODUCTS_SHOWN)
  const last = shortDate(r.lastPost)
  const meta = [r.location, m.rating !== null ? `★${fmtNumber(m.rating, { maximumFractionDigits: 2 })}` : null, x.nProducts(r.products.length), x.nLinks(r.links)].filter(Boolean).join(' · ')
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="flex items-center gap-2.5">
        <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-[10px] text-base font-bold', AVATARS[hash(r.key) % AVATARS.length])} aria-hidden>
          {(name.trim()[0] ?? '?').toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="line-clamp-2 leading-snug font-bold">{name}</span>
            {r.official && <span className="shrink-0 rounded-full bg-ok/15 px-1.5 text-[11px] font-bold text-ok">Official</span>}
          </div>
          <div className="text-xs break-words text-muted-foreground">{meta}</div>
        </div>
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg border border-input px-3 text-xs font-semibold hover:bg-foreground/8">
          <span className="hidden sm:inline">{open ? x.hideProducts : x.showProducts}</span>
          <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-label={open ? x.hideProducts : x.showProducts} />
        </button>
      </div>
      <div className="mt-2.5 grid grid-cols-3 gap-2 @4xl/main:grid-cols-6">
        <Metric label={x.mCommission} value={m.commission !== null ? x.mUpTo(rp(m.commission)) : DASH} sub={m.commissionPct ? pctText(m.commissionPct) : undefined} tone={m.commission !== null ? 'text-ok' : undefined} />
        <Metric label={x.mSold} value={m.sold !== null ? compact(m.sold) : DASH} sub={m.sold !== null ? x.mAllLinks : undefined} />
        <Metric label={x.mCreators} value={m.creators !== null ? compact(m.creators) : DASH} sub={m.creators !== null ? x.mCompetition : undefined} />
        <Metric label={x.mPrice} value={priceText(m.price)} />
        <Metric label={x.mVideos} value={counted(state, String(r.videos))} sub={state === 'ready' && last ? x.mLast(last) : undefined} />
        <Metric label={x.mUnused} value={r.links > 0 ? `${r.unusedLinks} / ${r.links}` : DASH} tone={r.unusedLinks > 0 ? 'text-warn' : undefined} bar={r.links > 0 ? r.unusedLinks / r.links : null} />
      </div>
      {open && (
        <div className="mt-3 border-t pt-2">
          <div className="hidden overflow-x-auto @3xl/main:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-[11px] font-semibold text-muted-foreground">
                  <th className="py-1.5 pr-2 text-left font-semibold">{x.cols.product}</th>
                  {[x.cols.commission, x.cols.sold, x.cols.creators, x.cols.price, x.cols.videos, x.cols.unused].map((c) => (
                    <th key={c} className="px-2 py-1.5 text-right font-semibold whitespace-nowrap">{c}</th>
                  ))}
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {prods.map((sp) => (
                  <ProductRow key={sp.product.id} sp={sp} state={state} open={openProduct === sp.product.id} onToggle={() => setOpenProduct(openProduct === sp.product.id ? null : sp.product.id)} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-2 @3xl/main:hidden">
            {prods.map((sp) => (
              <ProductCard key={sp.product.id} sp={sp} state={state} open={openProduct === sp.product.id} onToggle={() => setOpenProduct(openProduct === sp.product.id ? null : sp.product.id)} />
            ))}
          </div>
          {!all && r.products.length > PRODUCTS_SHOWN && (
            <button className="mt-1 h-11 w-full text-sm font-medium text-primary hover:underline" onClick={() => setAll(true)}>
              {x.showAllN(r.products.length)}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/** The product's numbers as the table and the phone card both show them. */
function productFacts(sp: SellerProduct, state: CountState, x: ReturnType<typeof useT>['products']['sellers']) {
  const s = sp.best?.stats
  const hasCommission = !!sp.best && !s?.no_offer && typeof s?.commission === 'number'
  const pctVal = hasCommission && typeof s?.commission_pct === 'number' ? s.commission_pct : null
  const last = shortDate(sp.lastPost)
  return {
    commission: hasCommission ? rp(s!.commission as number) : DASH,
    pct: pctVal,
    hasCommission,
    sold: sp.money.sold !== null ? compact(sp.money.sold) : DASH,
    creators: sp.money.creators !== null ? compact(sp.money.creators) : DASH,
    price: priceText(sp.money.price),
    videos: counted(state, `${sp.videos}`) + (state === 'ready' && last ? ` · ${last}` : ''),
    unused: sp.activeLinks > 0 ? x.nOf(sp.unused, sp.activeLinks) : DASH,
    warn: sp.unused > 0,
    never: state === 'ready' && sp.videos === 0,
  }
}

function ProductRow({ sp, state, open, onToggle }: { sp: SellerProduct; state: CountState; open: boolean; onToggle: () => void }) {
  const t = useT()
  const x = t.products.sellers
  const f = productFacts(sp, state, x)
  const name = productLabel(sp.product, t)
  return (
    <>
    <tr className={cn('border-b last:border-b-0', open && 'border-b-0')}>
      <td className="py-1.5 pr-2">
        <div className="flex items-center gap-2">
          <Thumb src={photoUrl(sp.product)} className="aspect-square size-8 shrink-0 rounded-md" />
          <span className="line-clamp-2 min-w-0 leading-snug">{name}</span>
          {f.never && <span className="shrink-0 rounded-full bg-warn/15 px-1.5 text-[11px] font-bold whitespace-nowrap text-warn">{x.neverTag}</span>}
        </div>
      </td>
      <td className={cn('px-2 text-right whitespace-nowrap tabular-nums', f.hasCommission && 'text-ok')}>
        <b>{f.commission}</b>
        {f.pct !== null && <> · <PctBadge value={f.pct} /></>}
      </td>
      <td className="px-2 text-right whitespace-nowrap tabular-nums">{f.sold}</td>
      <td className="px-2 text-right whitespace-nowrap tabular-nums">{f.creators}</td>
      <td className="px-2 text-right whitespace-nowrap tabular-nums">{f.price}</td>
      <td className={cn('px-2 text-right whitespace-nowrap tabular-nums', sp.videos === 0 && state === 'ready' && 'text-muted-foreground')}>{f.videos}</td>
      <td className={cn('px-2 text-right whitespace-nowrap tabular-nums', f.warn ? 'text-warn' : 'text-muted-foreground')}>{f.unused}</td>
      <td className="pl-2 text-right">
        <div className="flex items-center justify-end gap-1">
          <Link to={`/products/${encodeURIComponent(sp.product.id)}`} title={t.products.openDetail(name)} className="inline-flex h-11 items-center rounded-lg border border-input px-3 text-xs font-semibold hover:bg-foreground/8 md:h-9">
            {x.open}
          </Link>
          <LinksToggle open={open} onToggle={onToggle} n={sp.links.length} />
        </div>
      </td>
    </tr>
    {open && (
      <tr className="border-b">
        <td colSpan={8} className="pb-2 pl-10">
          <SellerLinks sp={sp} />
        </td>
      </tr>
    )}
    </>
  )
}

function ProductCard({ sp, state, open, onToggle }: { sp: SellerProduct; state: CountState; open: boolean; onToggle: () => void }) {
  const t = useT()
  const x = t.products.sellers
  const f = productFacts(sp, state, x)
  const name = productLabel(sp.product, t)
  const cell = (label: string, value: ReactNode, tone?: string) => (
    <div className="min-w-0">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={cn('text-xs font-semibold break-words tabular-nums', tone)}>{value}</div>
    </div>
  )
  return (
    <div className="rounded-lg border p-2.5">
      <div className="flex items-start gap-2.5">
        <Thumb src={photoUrl(sp.product)} className="aspect-square size-11 shrink-0 rounded-md" />
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 leading-snug font-medium">{name}</div>
          {f.never && <span className="mt-0.5 inline-block rounded-full bg-warn/15 px-1.5 text-[11px] font-bold text-warn">{x.neverTag}</span>}
        </div>
        <Link to={`/products/${encodeURIComponent(sp.product.id)}`} title={t.products.openDetail(name)} className="flex h-11 shrink-0 items-center rounded-lg border border-input px-3 text-xs font-semibold hover:bg-foreground/8">
          {x.open}
        </Link>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {cell(x.cols.commission, f.pct !== null ? <>{f.commission} · <PctBadge value={f.pct} /></> : f.commission, f.hasCommission ? 'text-ok' : undefined)}
        {cell(x.cols.sold, f.sold)}
        {cell(x.cols.creators, f.creators)}
        {cell(x.cols.price, f.price)}
        {cell(x.cols.videos, f.videos)}
        {cell(x.cols.unused, f.unused, f.warn ? 'text-warn' : undefined)}
      </div>
      <div className="mt-1 flex justify-end">
        <LinksToggle open={open} onToggle={onToggle} n={sp.links.length} />
      </div>
      {open && <SellerLinks sp={sp} />}
    </div>
  )
}

function LinksToggle({ open, onToggle, n }: { open: boolean; onToggle: () => void; n: number }) {
  const x = useT().products.sellers
  return (
    <button type="button" aria-expanded={open} aria-label={x.nLinks(n)} title={x.nLinks(n)} onClick={onToggle} className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-foreground/8 md:size-9">
      <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
    </button>
  )
}

/** This seller's links of one product: what each pays and sells, how often it was posted, and a way to open it. */
function SellerLinks({ sp }: { sp: SellerProduct }) {
  const t = useT()
  const x = t.products.sellers
  return (
    <div className="grid gap-2 pt-1">
      {sp.links.map((l) => {
        const s = l.stats
        const com = s && !s.no_offer && typeof s.commission === 'number' ? rp(s.commission) : DASH
        const comPct = com !== DASH && typeof s?.commission_pct === 'number' ? s.commission_pct : null
        const sold = typeof s?.sold_month === 'number' ? compact(s.sold_month) : DASH
        return (
          <div key={l.id} className="flex items-center gap-2 rounded-lg bg-muted/40 p-2">
            <div className="grid min-w-0 flex-1 gap-1">
              <LinkSummary link={l} product={sp.product} compact />
              <span className="text-xs text-muted-foreground">
                <span className={com === DASH ? undefined : 'text-ok'}>{com}</span>
                {comPct !== null && <> · <PctBadge value={comPct} /></>} · {x.soldMonth(sold)} · {x.nPosted(l.posts ?? 0)}
              </span>
            </div>
            <a href={l.url} target="_blank" rel="noreferrer" aria-label={t.products.openLink} title={t.products.openLink} className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-input hover:bg-foreground/8 md:size-9">
              <ExternalLink className="size-4" />
            </a>
          </div>
        )
      })}
    </div>
  )
}
