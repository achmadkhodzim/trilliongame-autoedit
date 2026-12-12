import { ChevronDown, ExternalLink, Search, X } from 'lucide-react'
import { useId, useState } from 'react'
import { Thumb } from '@/components/common'
import { LinkPhoto } from '@/components/products/LinkPhoto'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PLATFORM_NAMES, type LinkStats, type Platform, type Product, type ProductLink } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { dataFrom } from '@/lib/linkStats'
import { matchLinks, pageOf, pickedFirst, suggested, suggestedCount, type PickChip } from '@/lib/linkPicker'
import { accountUseText, defaultLinkSort, linkName, sortLinks, videoCount, type LinkSort } from '@/lib/links'
import { count, pct, rp, shortUrl } from '@/lib/productTable'
import { cn } from '@/lib/utils'

/** How many rows a long list shows at first and adds on each "Load more". */
const STEP = 10
/** Other products' links show this many at first, then STEP more at a time. */
const OTHER_FIRST = 6
const SORTS: Record<Platform, LinkSort[]> = {
  shopee: ['sold_month', 'commission', 'fewest', 'most', 'last_used', 'newest'],
  tiktok: ['fewest', 'most', 'last_used', 'newest'],
}

/** The seller links of a report: the video's own product as Suggested (full rows, the top of the
 *  chosen sort), a search with chips and the whole list folded as a table; other
 *  products' links below in the same sort. Long lists show a few rows and "Load more". */
export function LinkPicker({ product, others, platform, picked, limit, busy, onToggle, onUseSuggested, onHideOther }: {
  product: Product | undefined
  others: Product[]
  platform: Platform
  picked: string[]
  limit: number | null
  busy: boolean
  onToggle: (id: string, on: boolean) => void
  onUseSuggested: (ids: string[]) => void
  onHideOther: (pid: string) => void
}) {
  const u = useT().upload
  const [query, setQuery] = useState('')
  const [chips, setChips] = useState<PickChip[]>([])
  const [sort, setSort] = useState<LinkSort>(defaultLinkSort(platform))
  const [hitsShown, setHitsShown] = useState(STEP)
  const [allShown, setAllShown] = useState(STEP)
  const [otherShown, setOtherShown] = useState<Record<string, number>>({})
  const full = limit !== null && picked.length >= limit
  const row = (l: ProductLink) => (picked.includes(l.id) ? picked.indexOf(l.id) + 1 : 0)
  const disabled = (l: ProductLink) => busy || (!picked.includes(l.id) && full)

  const own = (product?.links ?? []).filter((l) => l.platform === platform)
  const ownShown = sortLinks(own.filter((l) => l.active || picked.includes(l.id)), sort)
  const sugg = suggested(own, platform, limit, sort)
  const suggIds = sugg.map((l) => l.id)
  const ownIds = new Set(own.map((l) => l.id))
  const useCount = suggestedCount(suggIds.length, picked.filter((id) => !ownIds.has(id)).length, limit)
  const suggRows = pickedFirst(sugg, picked, own)
  const useShown = suggIds.length > 0 && !(picked.length === suggIds.length && picked.every((id, i) => id === suggIds[i]))
  const searching = query.trim() !== '' || chips.length > 0
  const hits = pageOf(searching ? matchLinks(ownShown, query, chips) : [], hitsShown)
  const allPage = pageOf(ownShown, allShown)
  const toggleChip = (c: PickChip) => {
    setChips((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c]))
    setHitsShown(STEP)
  }
  const chipDefs: { key: PickChip; label: string }[] = [
    { key: 'never', label: u.chipNever },
  ]

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {product && (
        <section className="grid grid-cols-[minmax(0,1fr)] gap-1.5" aria-label={u.suggested}>
          <div className="flex min-h-11 items-center justify-between md:min-h-9 gap-2">
            <p className="text-sm font-medium">{u.suggested}</p>
            <div className="flex flex-wrap items-center justify-end gap-2">
            <SortSelect platform={platform} value={sort} onChange={setSort} />
            {useShown && (
              <Button size="sm" variant="outline" className="min-h-11 md:min-h-8" disabled={busy} onClick={() => onUseSuggested(suggIds)}>
                {u.useThese(useCount)}
              </Button>
            )}
            </div>
          </div>
          {suggRows.length === 0 && <p className="px-1 text-xs text-muted-foreground">{u.noPlatformLinks(PLATFORM_NAMES[platform])}</p>}
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            {suggRows.map((l) => (
              <LinkRow key={l.id} l={l} product={product} platform={platform} n={row(l)} disabled={disabled(l)} onToggle={(on) => onToggle(l.id, on)} />
            ))}
          </ul>

          {ownShown.length > 0 && (<>
          <div className="flex items-center gap-1.5">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <Input className="h-11 md:h-9" value={query} onChange={(e) => { setQuery(e.target.value); setHitsShown(STEP) }} placeholder={u.searchLinks} aria-label={u.searchLinks} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {chipDefs.map((c) => (
              <button
                key={c.key}
                type="button"
                aria-pressed={chips.includes(c.key)}
                onClick={() => toggleChip(c.key)}
                className={cn(
                  'inline-flex min-h-11 items-center rounded-full border px-3 text-xs md:min-h-8',
                  chips.includes(c.key) ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
          </>)}
          {searching && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
              {hits.rows.length === 0
                ? <p className="px-1 text-xs text-muted-foreground">{u.noLinkMatch}</p>
                : <LinkTable links={hits.rows} product={product} platform={platform} row={row} disabled={disabled} onToggle={onToggle} />}
              {hits.left > 0 && <LoadMore left={hits.left} onClick={() => setHitsShown((n) => n + STEP)} />}
            </div>
          )}

          {ownShown.length > 0 && (
            <details className="group grid gap-1.5">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md border px-3 text-sm font-medium hover:border-foreground md:min-h-9 [&::-webkit-details-marker]:hidden">
                {u.showAllLinks(ownShown.length)}
                <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
                <LinkTable links={allPage.rows} product={product} platform={platform} row={row} disabled={disabled} onToggle={onToggle} />
                {allPage.left > 0 && <LoadMore left={allPage.left} onClick={() => setAllShown((n) => n + STEP)} />}
              </div>
            </details>
          )}
        </section>
      )}

      {others.map((p) => {
        const links = sortLinks((p.links ?? []).filter((l) => l.platform === platform && (l.active || picked.includes(l.id))), sort)
        const hide = !links.some((l) => picked.includes(l.id))
        const page = pageOf(links, otherShown[p.id] ?? OTHER_FIRST)
        return (
          <section key={p.id} className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <ProductHead p={p} n={links.length} platform={platform} onHide={hide ? () => onHideOther(p.id) : undefined} />
            {links.length === 0 && <p className="px-1 text-xs text-muted-foreground">{u.noPlatformLinks(PLATFORM_NAMES[platform])}</p>}
            <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
              {page.rows.map((l) => (
                <CompactRow key={l.id} l={l} product={p} n={row(l)} disabled={disabled(l)} onToggle={(on) => onToggle(l.id, on)} />
              ))}
            </ul>
            {page.left > 0 && (
              <LoadMore left={page.left} onClick={() => setOtherShown((m) => ({ ...m, [p.id]: page.rows.length + STEP }))} />
            )}
          </section>
        )
      })}
    </div>
  )
}

/** The order of every list in the picker, and which links Suggested takes; TikTok links have no
 *  sales numbers to sort by. */
function SortSelect({ platform, value, onChange }: { platform: Platform; value: LinkSort; onChange: (v: LinkSort) => void }) {
  const u = useT().upload
  return (
    <Select value={value} onValueChange={(v) => onChange(v as LinkSort)}>
      <SelectTrigger className="w-48 data-[size=default]:h-11 md:data-[size=default]:h-8" aria-label={u.sortLinks}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {SORTS[platform].map((k) => (
          <SelectItem key={k} value={k}>{u.linkSort[k]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** "Load more (n left)" under a list that shows a few rows at a time. */
function LoadMore({ left, onClick }: { left: number; onClick: () => void }) {
  const u = useT().upload
  return (
    <Button size="sm" variant="ghost" className="min-h-11 justify-self-start text-xs text-muted-foreground md:min-h-8" onClick={onClick}>
      {u.loadMore(left)}
    </Button>
  )
}

/** A product's row above its links: photo, name, id and how many links it has on the platform;
 *  `onHide` puts away a product added by search that has no picked link. */
export function ProductHead({ p, n, platform, onHide }: { p: Product; n: number; platform: Platform; onHide?: () => void }) {
  const u = useT().upload
  return (
    <div className="flex items-center gap-2.5 rounded-lg bg-surface-high p-2">
      <Thumb src={p.has_photo ? `/api/products/${p.id}/photo` : null} className="aspect-square size-10 shrink-0 rounded-md" />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-sm font-medium">{p.name || p.id}</span>
        <span className="truncate text-xs text-muted-foreground">{[p.id, platform === 'shopee' ? u.shopeeLinksOf(n) : u.nLinks(n)].join(' · ')}</span>
      </span>
      {onHide && (
        <Button variant="ghost" size="icon" className="size-8 shrink-0" aria-label={u.hideProduct} title={u.hideProduct} onClick={onHide}>
          <X />
        </Button>
      )}
    </div>
  )
}

/** One seller link to tick, full size, with the Shopee item's own photo (the product's, dashed,
 *  until the helper has read it); `n` is its place in the picked order, 0 when not picked. */
function LinkRow({ l, product, platform, n, disabled, onToggle }: { l: ProductLink; product: Product; platform: Platform; n: number; disabled: boolean; onToggle: (on: boolean) => void }) {
  const t = useT()
  const u = t.upload
  const label = linkName(l, t)
  const byAccount = accountUseText(l)
  return (
    <li>
      <label className={cn('relative flex cursor-pointer items-start gap-2.5 rounded-lg border px-2.5 py-2 text-xs has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50', n > 0 && 'border-primary/60 bg-secondary/40')}>
        <input type="checkbox" className="peer sr-only" checked={n > 0} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />
        <OrderBox n={n} />
        <LinkPhoto link={l} product={product} className="size-12 shrink-0 rounded-md lg:size-16" />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-start sm:gap-2">
            <span className="line-clamp-2 min-w-0 text-sm leading-snug font-medium" title={label}>{label}</span>
            <span className="shrink-0 text-muted-foreground sm:ml-auto">{videoCount(l.posts, t)}</span>
          </span>
          {byAccount && <span className="truncate text-muted-foreground">{u.postedBy(byAccount)}</span>}
          {platform === 'shopee' && <LinkFacts link={l} stats={l.stats ?? null} />}
          <span className="truncate font-mono text-[11px] text-muted-foreground" title={l.url}>{shortUrl(l.url)}</span>
        </span>
        <a href={l.url} target="_blank" rel="noreferrer" aria-label={u.openName(label)} title={u.openName(label)} className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/8 hover:text-primary" onClick={(e) => e.stopPropagation()}>
          <ExternalLink className="size-3.5" />
        </a>
      </label>
    </li>
  )
}

/** A product's links as a table: tick (picked order), photo and title (shop under it when the
 *  pop-up is narrow), shop, commission, sold a month, creators and videos. On a phone-narrow
 *  pop-up the number columns fold into one line under the title. The tick and the
 *  title both toggle the link; TikTok links have no numbers, so they show shop and videos only. */
function LinkTable({ links, product, platform, row, disabled, onToggle }: {
  links: ProductLink[]
  product: Product
  platform: Platform
  row: (l: ProductLink) => number
  disabled: (l: ProductLink) => boolean
  onToggle: (id: string, on: boolean) => void
}) {
  const t = useT()
  const u = t.upload
  const c = t.products.linkCol
  const shopee = platform === 'shopee'
  const th = 'px-2 py-1.5 text-left text-[11px] font-medium text-muted-foreground'
  return (
    <div className="@container overflow-hidden rounded-md border">
      <table className="w-full table-fixed text-xs">
        <thead className="bg-muted/40">
          <tr>
            <th className={cn(th, 'w-9')}><span className="sr-only">{u.pickCol}</span></th>
            <th className={th}>{u.linkCol}</th>
            <th className={cn(th, 'hidden w-28 @lg:table-cell')}>{u.shopCol}</th>
            {shopee && <th className={cn(th, 'hidden w-20 text-right @sm:table-cell')}>{c.commission}</th>}
            {shopee && <th className={cn(th, 'hidden w-16 text-right @sm:table-cell')}>{c.sold_month}</th>}
            {shopee && <th className={cn(th, 'hidden w-16 text-right @md:table-cell')}>{c.creators}</th>}
            <th className={cn(th, 'hidden w-12 text-right @sm:table-cell')}>{c.videos}</th>
          </tr>
        </thead>
        <tbody>
          {links.map((l) => (
            <TableRow key={l.id} l={l} product={product} shopee={shopee} n={row(l)} disabled={disabled(l)} onToggle={(on) => onToggle(l.id, on)} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TableRow({ l, product, shopee, n, disabled, onToggle }: { l: ProductLink; product: Product; shopee: boolean; n: number; disabled: boolean; onToggle: (on: boolean) => void }) {
  const t = useT()
  const id = useId()
  const label = linkName(l, t)
  const s = l.stats
  const td = 'px-2 py-1 align-middle'
  const num = cn(td, 'text-right tabular-nums text-muted-foreground')
  return (
    <tr className={cn('border-t', n > 0 && 'bg-secondary/40', disabled && 'opacity-50')}>
      <td className={td}>
        <label htmlFor={id} className={cn('flex min-h-11 items-center justify-center md:min-h-9', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
          <input id={id} type="checkbox" className="peer sr-only" checked={n > 0} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />
          <OrderBox n={n} center />
        </label>
      </td>
      <td className={td}>
        <label htmlFor={id} className={cn('flex min-w-0 items-center gap-2', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
          <LinkPhoto link={l} product={product} className="size-8 shrink-0 rounded" />
          <span className="grid min-w-0">
            <span className="truncate text-sm" title={label}>{label}</span>
            {l.seller && <span className="truncate text-[11px] text-muted-foreground @lg:hidden" title={l.seller}>{l.seller}</span>}
            <span className="truncate text-[11px] text-muted-foreground @sm:hidden">
              {shopee && !s?.no_offer && s?.commission_pct != null && <span className="font-medium text-ok">{pct(s.commission_pct)} · </span>}
              {shopee && s?.sold_month != null && `${t.products.stats.soldMonth(count(s.sold_month))} · `}
              {videoCount(l.posts, t)}
            </span>
          </span>
        </label>
      </td>
      <td className={cn(td, 'hidden truncate text-muted-foreground @lg:table-cell')} title={l.seller ?? undefined}>{l.seller || '–'}</td>
      {shopee && (
        <td className={cn(num, 'hidden @sm:table-cell', !s?.no_offer && s?.commission_pct != null && 'font-medium text-ok')}>
          {s?.no_offer || s?.commission_pct == null ? '–' : pct(s.commission_pct)}
          {!s?.no_offer && s?.commission != null && <span className="block text-[11px] font-normal text-muted-foreground">{rp(s.commission)}</span>}
        </td>
      )}
      {shopee && <td className={cn(num, 'hidden @sm:table-cell')}>{s?.sold_month != null ? count(s.sold_month) : '–'}</td>}
      {shopee && <td className={cn(num, 'hidden @md:table-cell')}>{s?.creators != null ? count(s.creators) : '–'}</td>}
      <td className={cn(num, 'hidden @sm:table-cell')}>{l.posts ?? 0}</td>
    </tr>
  )
}

/** A one-line seller link: tick, small photo, listing title, seller and commission · sold a month. */
function CompactRow({ l, product, n, disabled, onToggle }: { l: ProductLink; product: Product; n: number; disabled: boolean; onToggle: (on: boolean) => void }) {
  const t = useT()
  const label = linkName(l, t)
  const s = l.stats
  const facts = [s?.commission_pct != null ? pct(s.commission_pct) : '', s?.sold_month != null ? t.products.stats.soldMonth(count(s.sold_month)) : ''].filter(Boolean).join(' · ')
  return (
    <li>
      <label className={cn('relative flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-xs md:min-h-9 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50', n > 0 && 'border-primary/60 bg-secondary/40')}>
        <input type="checkbox" className="peer sr-only" checked={n > 0} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />
        <OrderBox n={n} center />
        <LinkPhoto link={l} product={product} className="size-8 shrink-0 rounded" />
        <span className="min-w-0 flex-1 truncate text-sm" title={label}>{label}</span>
        {l.seller && <span className="hidden max-w-[30%] shrink-0 truncate text-muted-foreground sm:inline" title={l.seller}>{l.seller}</span>}
        {facts && <span className="shrink-0 text-muted-foreground">{facts}</span>}
      </label>
    </li>
  )
}

/** The tick of a seller link: its place in the picked order (1, 2, 3…), which is the order the
 *  links go into the post (Shopee's basket order); an empty box when not picked. */
export function OrderBox({ n, center }: { n: number; center?: boolean }) {
  return (
    <span aria-hidden className={cn('flex size-5 shrink-0 items-center justify-center rounded-md border-2 text-[11px] font-bold tabular-nums peer-focus-visible:ring-2 peer-focus-visible:ring-ring', !center && 'mt-0.5', n ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/50 bg-background')}>
      {n || ''}
    </span>
  )
}

/** A Shopee link's numbers: price, commission (in the success colour), sales, creators (in the
 *  warning colour: more creators, more competition), total sold, rating, and how old they are. */
function LinkFacts({ link, stats }: { link: ProductLink; stats: LinkStats | null }) {
  const t = useT()
  const x = t.products.stats
  if (!stats) return <span className="text-muted-foreground">{t.upload.noNumbers}</span>
  const commission = stats.no_offer
    ? x.noOffer
    : [stats.commission_pct != null ? pct(stats.commission_pct) : '', stats.commission != null ? x.perSale(count(stats.commission)) : ''].filter(Boolean).join(' · ')
  return (
    <span className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-muted-foreground">
      {stats.price != null && <span className="font-medium text-foreground">{rp(stats.price)}</span>}
      {stats.location && <span>{stats.location}</span>}
      {commission && <span className={cn(!stats.no_offer && 'font-medium text-ok')}>{commission}</span>}
      {stats.sold_month != null && <span>{x.soldMonth(count(stats.sold_month))}</span>}
      {stats.creators != null && <span className="text-warn">{x.creators(stats.creators, count(stats.creators))}</span>}
      {stats.sold_total != null && <span>{x.soldTotal(count(stats.sold_total))}</span>}
      {stats.rating != null && <span>★ {stats.rating.toFixed(1)}</span>}
      {link.stats_at != null && <span>{dataFrom(link.stats_at, t)}</span>}
    </span>
  )
}
