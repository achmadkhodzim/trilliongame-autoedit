import { ArrowDown, ArrowUp, ChevronRight, ChevronsUpDown, CircleAlert } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Thumb } from '@/components/common'
import type { Product } from '@/lib/api'
import { fmtDate, useT } from '@/lib/i18n'
import { count, pct, rp, type ProductSort, type ProductSummary, type SortState } from '@/lib/productTable'
import { cn } from '@/lib/utils'
import { photoUrl, productLabel } from './ProductParts'

export type ProductRow = { p: Product; s: ProductSummary }

const NUMERIC: ProductSort[] = ['price', 'commission', 'sold_month', 'creators', 'links', 'videos', 'added']
const TIP = new Set<ProductSort>(['price', 'commission', 'sold_month', 'creators'])

/** The product library as a table: click a header to sort (again to flip), click a row to open
 *  the product. The product column stays put while the numbers scroll sideways on a phone. */
export function ProductTable({ rows, sort, onSort, selected, onToggle, canEdit }: {
  rows: ProductRow[]
  sort: SortState
  onSort: (key: ProductSort) => void
  selected: Set<string>
  onToggle: (id: string) => void
  canEdit: boolean
}) {
  const t = useT()
  const nav = useNavigate()
  const cols: ProductSort[] = ['price', 'commission', 'sold_month', 'creators', 'links', 'videos', 'added']
  const label = (k: ProductSort) => (k === 'name' ? t.products.col.product : t.products.col[k])
  const open = (e: MouseEvent, id: string) => {
    if ((e.target as HTMLElement).closest('a,button,input,label')) return
    nav(`/products/${encodeURIComponent(id)}`)
  }
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="overflow-x-auto overscroll-x-contain">
        <table className="w-full min-w-[860px] border-collapse text-sm">
          <thead>
            <tr className="border-b bg-surface-high text-xs text-muted-foreground">
              <Head k="name" sort={sort} onSort={onSort} label={label('name')} className="sticky left-0 z-10 w-[200px] bg-surface-high pl-3 sm:w-auto" />
              {cols.map((k) => (
                <Head key={k} k={k} sort={sort} onSort={onSort} label={label(k)} tip={TIP.has(k) ? t.products.colTip[k as keyof typeof t.products.colTip] : undefined} numeric={NUMERIC.includes(k)} />
              ))}
              <th className="w-8" aria-hidden />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ p, s }) => {
              const on = selected.has(p.id)
              const name = productLabel(p, t)
              return (
                <tr
                  key={p.id}
                  onClick={(e) => open(e, p.id)}
                  className={cn('group cursor-pointer border-b last:border-b-0 hover:bg-foreground/[0.04]', on && 'bg-secondary/40 hover:bg-secondary/50')}
                >
                  <td className={cn('sticky left-0 z-10 bg-card py-2 pr-3 pl-3 group-hover:bg-[color-mix(in_oklab,var(--card),var(--foreground)_4%)]', on && 'bg-[color-mix(in_oklab,var(--card),var(--secondary)_40%)]')}>
                    <div className="flex items-center gap-2.5">
                      {canEdit && (
                        <input type="checkbox" checked={on} onChange={() => onToggle(p.id)} className="size-4 shrink-0 cursor-pointer accent-primary" aria-label={t.products.selectItem(name)} />
                      )}
                      <Thumb src={photoUrl(p)} className="aspect-square size-11 shrink-0 rounded-md" />
                      <div className="grid min-w-0 gap-0.5">
                        <Link to={`/products/${encodeURIComponent(p.id)}`} className={cn('line-clamp-2 leading-snug font-medium hover:underline', !p.name && 'text-muted-foreground')} title={t.products.openDetail(name)}>
                          {name}
                        </Link>
                        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                          {p.incomplete && <CircleAlert className="size-3 shrink-0 text-warn" aria-label={!p.name && !p.has_photo ? t.products.needsBoth : !p.name ? t.products.needsName : t.products.needsPhoto} />}
                          <span className="truncate">
                            {s.shops[0] ?? p.id}
                            {s.shops.length > 1 && ` ${t.products.shopCount(s.shops.length - 1)}`}
                          </span>
                        </span>
                      </div>
                    </div>
                  </td>
                  <Num>{s.price != null ? rp(s.price) : <Dash />}</Num>
                  <Num>
                    {s.commission != null || s.commissionPct != null ? (
                      <span className="grid">
                        <span className="font-medium text-ok">{s.commission != null ? rp(s.commission) : pct(s.commissionPct!)}</span>
                        {s.commission != null && s.commissionPct != null && <span className="text-xs text-muted-foreground">{pct(s.commissionPct)}</span>}
                      </span>
                    ) : s.noOffer ? (
                      <span className="text-xs text-muted-foreground">{t.products.noOfferShort}</span>
                    ) : (
                      <Dash />
                    )}
                  </Num>
                  <Num>{s.soldMonth != null ? count(s.soldMonth) : <Dash />}</Num>
                  <Num>{s.creators != null ? count(s.creators) : <Dash />}</Num>
                  <Num>
                    <span className="grid text-xs">
                      <span className={cn(s.shopee ? 'text-shopee' : 'text-muted-foreground')}>{s.shopee} Shopee</span>
                      <span className={cn(s.tiktok ? 'text-tiktok' : 'text-muted-foreground')}>{s.tiktok} TikTok</span>
                    </span>
                  </Num>
                  <Num>
                    {p.n_done ? (
                      <Link to={`/jobs?product=${encodeURIComponent(p.id)}&filter=done`} className="text-primary hover:underline" title={t.products.videoCount(p.n_done)}>
                        {p.n_done}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </Num>
                  <Num className="text-xs whitespace-nowrap text-muted-foreground">{p.created ? fmtDate(p.created, { day: 'numeric', month: 'short', year: '2-digit' }) : <Dash />}</Num>
                  <td className="pr-2 text-muted-foreground">
                    <ChevronRight className="size-4 opacity-50 group-hover:opacity-100" />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Head({ k, sort, onSort, label, tip, numeric, className }: { k: ProductSort; sort: SortState; onSort: (k: ProductSort) => void; label: string; tip?: string; numeric?: boolean; className?: string }) {
  const t = useT()
  const on = sort.key === k
  const Icon = !on ? ChevronsUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th scope="col" aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={cn('px-2 py-0 font-medium', numeric ? 'text-right' : 'text-left', className)}>
      <button
        type="button"
        onClick={() => onSort(k)}
        title={tip ? `${tip}. ${t.products.sortCol(label)}` : t.products.sortCol(label)}
        className={cn('inline-flex h-10 items-center gap-1 rounded-md px-1 whitespace-nowrap hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring', on && 'text-foreground', numeric && 'flex-row-reverse')}
      >
        {label}
        <Icon className={cn('size-3.5 shrink-0', !on && 'opacity-40')} />
      </button>
    </th>
  )
}

function Num({ children, className }: { children: ReactNode; className?: string }) {
  return <td className={cn('px-3 py-2 text-right tabular-nums', className)}>{children}</td>
}

const Dash = () => <span className="text-muted-foreground/60">–</span>
