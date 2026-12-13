import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ExternalLink, ImageOff, Loader2, MoreHorizontal, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Segmented } from '@/components/Segmented'
import { SortHead } from '@/components/SortHead'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { api, type Product, type ProductLink } from '@/lib/api'
import { fmtDate, useT } from '@/lib/i18n'
import { effectiveLinkView, filterLinkList, saveLinkView, savedLinkView, type LinkFilterChip, type LinkView } from '@/lib/linkList'
import { dataFrom, statLine } from '@/lib/linkStats'
import { accountUseText, linkName, linkPlatform, videoCount } from '@/lib/links'
import { canReadAgain, DEFAULT_LINK_SORT, nextLinkSort, parseLinkSort, SLIM_COLS, sortLinkRows, type LinkCol, type LinkSortState } from '@/lib/linkTable'
import { useCanEditProducts } from '@/lib/me'
import { count, rp, shortUrl } from '@/lib/productTable'
import { useIsMd } from '@/lib/useIsMd'
import { cn } from '@/lib/utils'
import { LinkSummary } from './LinkSummary'
import { LinkVideos, type LinkFilter } from './LinkVideos'
import { LinkPhoto } from './LinkPhoto'
import { photoUrl } from './ProductParts'
import { PctBadge } from '@/components/PctBadge'

const NAMES = { shopee: 'Shopee', tiktok: 'TikTok' } as const
const SORT_KEY = 'product.links.sort'

/** A product's seller links as Cards (the phone view) or a slim table (md and up): each link's own
 *  photo, its Shopee numbers and how often it was used. A card or table row opens to its details
 *  and its newest videos. Owners and admins update, move, remove and add links here. */
export function ProductLinks({ product, onSeeAll }: { product: Product; onSeeAll?: (f: LinkFilter) => void }) {
  const t = useT()
  const canEdit = useCanEditProducts()
  // move targets: every product the user sees, whatever account the list is narrowed to; fetched once, only for editors
  const all = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/api/products'), staleTime: 30000, enabled: canEdit })
  const targets = all.data ?? []
  const links = product.links ?? []
  const nShopee = links.filter((l) => l.platform === 'shopee').length
  const [chip, setChip] = useState<LinkFilterChip>('all')
  const isMd = useIsMd()
  const [saved, setSaved] = useState<LinkView>(savedLinkView)
  const view = effectiveLinkView(saved, !isMd)
  const [sort, setSortState] = useState<LinkSortState>(() => {
    const s = parseLinkSort(localStorage.getItem(SORT_KEY))
    return SLIM_COLS.includes(s.key) ? s : DEFAULT_LINK_SORT // an old table's price or creators sort has no column now
  })
  const onSort = (k: LinkCol) => {
    const n = nextLinkSort(sort, k)
    localStorage.setItem(SORT_KEY, `${n.key}:${n.dir}`)
    setSortState(n)
  }
  const [preview, setPreview] = useState<ProductLink | null>(null)
  const [openId, setOpenId] = useState<string | null>(null) // the table row that is open
  const shown = sortLinkRows(filterLinkList(links, chip), sort)
  const update = useUpdateData(product)
  const activeShopee = links.filter((l) => l.platform === 'shopee' && l.active)
  const noData = activeShopee.filter((l) => !l.stats || Object.keys(l.stats).length === 0).length
  const seeAll = (f: LinkFilter) => onSeeAll?.(f)
  const nNever = filterLinkList(links, 'never').length
  const filterOptions: { value: LinkFilterChip; label: string }[] = [
    { value: 'all', label: t.products.platformAll(links.length) },
    { value: 'shopee', label: `Shopee (${nShopee})` },
    { value: 'tiktok', label: `TikTok (${links.length - nShopee})` },
    { value: 'never', label: `${t.products.chipNever} (${nNever})` },
  ]
  return (
    <div className="grid gap-3">
      {links.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="hidden sm:block">
            <Segmented value={chip} onChange={setChip} label={t.products.links} className="max-w-xl" options={filterOptions} />
          </div>
          <div className="flex flex-wrap gap-2 sm:hidden" role="group" aria-label={t.products.links}>
            {filterOptions.map((o) => (
              <button
                key={o.value}
                type="button"
                aria-pressed={chip === o.value}
                onClick={() => setChip(o.value)}
                className={cn('h-11 rounded-full border border-input px-3.5 text-sm font-medium transition-colors hover:bg-foreground/8', chip === o.value && 'bg-secondary text-secondary-foreground hover:bg-secondary')}
              >
                {o.label}
              </button>
            ))}
          </div>
          {isMd && (
            <Segmented
              value={view}
              onChange={(v: LinkView) => {
                saveLinkView(v)
                setSaved(v)
              }}
              label={t.products.viewLabel}
              className="w-48"
              options={[
                { value: 'cards', label: t.products.viewCards },
                { value: 'table', label: t.products.viewTable },
              ]}
            />
          )}
          {canEdit && activeShopee.length > 0 && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {noData > 0 && <span className="text-xs text-warn">{t.products.linksWithoutData(noData)}</span>}
              <Button size="sm" variant="outline" className="max-md:h-11" title={t.products.updateDataTip} disabled={update.isPending} onClick={() => update.mutate(undefined)}>
                {update.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />} {t.products.updateData}
              </Button>
            </div>
          )}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">{t.products.noLinksHere}</p>
      ) : view === 'cards' ? (
        <div className="grid gap-2.5 lg:grid-cols-2">
          {shown.map((l) => (
            <LinkCard key={l.id} link={l} product={product} canEdit={canEdit} targets={targets} onSeeAll={seeAll} onPreview={() => setPreview(l)} />
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto overscroll-x-contain rounded-xl border">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b bg-surface-high text-xs text-muted-foreground">
                {SLIM_COLS.map((k) => (
                  <SortHead key={k} k={k} sort={sort} onSort={onSort} label={t.products.linkCol[k]} numeric={k !== 'shop' && k !== 'last_used'} className={k === 'shop' ? 'w-[300px] pl-3' : undefined} />
                ))}
                <th className="w-10 px-2" aria-hidden />
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => (
                <LinkRow
                  key={l.id}
                  link={l}
                  product={product}
                  canEdit={canEdit}
                  targets={targets}
                  open={openId === l.id}
                  onToggle={() => setOpenId((o) => (o === l.id ? null : l.id))}
                  onSeeAll={seeAll}
                  onPreview={() => setPreview(l)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {preview && <PhotoDialog link={preview} product={product} onClose={() => setPreview(null)} />}
      {canEdit && <AddLink product={product} />}
    </div>
  )
}

/** Update data: the Chrome helper reads these links' Shopee pages and offer pages again (all the
 *  product's active Shopee links, or the given ones). The numbers arrive over the next minutes. */
function useUpdateData(product: Product) {
  const t = useT()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (linkIds: string[] | undefined) =>
      api.post<{ queued: number; no_ids: number }>(`/api/products/${product.id}/refresh-links`, linkIds ? { link_ids: linkIds } : {}),
    onSuccess: (r) => {
      toast.success(t.products.refreshQueued(r.queued, r.no_ids))
      if (r.queued) for (const s of [40, 90, 180]) setTimeout(() => qc.invalidateQueries({ queryKey: ['products'] }), s * 1000)
    },
    onError: (e) => toast.error((e as Error).message),
  })
}

/** Update data, move and remove of one link, with their pending state. */
function useLinkActions(link: ProductLink, product: Product, targets: Product[]) {
  const t = useT()
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: ['products'] })
  const move = useMutation({
    mutationFn: (to: string) => api.post<Product>(`/api/links/${link.id}/move`, { product_id: to }),
    onSuccess: (p) => {
      toast.success(t.products.linkMoved(p.name || p.id))
      refresh()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const remove = useMutation({
    mutationFn: () => api.del(`/api/links/${link.id}`),
    onSuccess: refresh,
    onError: (e) => toast.error((e as Error).message),
  })
  return { move, remove, update: useUpdateData(product), others: targets.filter((p) => p.id !== product.id), label: linkName(link, t), canOpen: canReadAgain(link) }
}

/** Update data, move to another product and remove: what owners and admins do with a link. */
function LinkActions({ link, product, targets, className }: { link: ProductLink; product: Product; targets: Product[]; className?: string }) {
  const t = useT()
  const { move, remove, update, others, label, canOpen } = useLinkActions(link, product, targets)
  const btn = 'flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 md:size-8'
  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {link.platform === 'shopee' && (
        <button
          type="button"
          className={btn}
          title={canOpen ? t.products.updateLinkTip : t.products.updateLinkNoIds}
          aria-label={t.products.updateLinkAria(label)}
          disabled={!canOpen || !link.active || update.isPending}
          onClick={() => update.mutate([link.id])}
        >
          {update.isPending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
        </button>
      )}
      <select
        className="h-11 w-32 rounded-md border bg-background px-1 text-xs md:h-8"
        value=""
        disabled={move.isPending || others.length === 0}
        onChange={(e) => e.target.value && move.mutate(e.target.value)}
        aria-label={t.products.moveAria(label)}
        title={t.products.moveTitle}
      >
        <option value="">{t.products.moveTo}</option>
        {others.map((p) => (
          <option key={p.id} value={p.id}>{p.name || p.id}</option>
        ))}
      </select>
      <button
        type="button"
        className={cn(btn, 'hover:text-bad')}
        title={t.products.removeLinkTitle}
        aria-label={t.products.removeLinkAria(label)}
        disabled={remove.isPending}
        onClick={() => confirm(t.products.removeLinkAsk(NAMES[link.platform], label, product.name || product.id)) && remove.mutate()}
      >
        <Trash2 className="size-4" />
      </button>
    </div>
  )
}

const ratingText = (link: ProductLink) => (link.stats?.rating != null ? `★ ${link.stats.rating.toFixed(1)}` : null)

function OpenLinkButton({ link, label }: { link: ProductLink; label: string }) {
  const t = useT()
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noreferrer"
      title={t.products.openLink}
      aria-label={`${t.products.openLink}: ${label}`}
      className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground md:size-8"
    >
      <ExternalLink className="size-4" />
    </a>
  )
}

/** One link as a card: photo and title with open-link and a menu on line 1; the numbers, the
 *  "n videos" toggle and when it was last used on line 2; its newest videos open underneath. */
function LinkCard({ link, product, canEdit, targets, onPreview, onSeeAll }: { link: ProductLink; product: Product; canEdit: boolean; targets: Product[]; onPreview: () => void; onSeeAll: (f: LinkFilter) => void }) {
  const t = useT()
  const label = linkName(link, t)
  const s = link.stats ?? {}
  const shopee = link.platform === 'shopee'
  const [open, setOpen] = useState(false)
  const nums = [shopee ? statLine(s, t, { pct: false }) : '', ratingText(link) ?? ''].filter(Boolean).join(' · ')
  const pctBadge = shopee && !s.no_offer && s.commission_pct != null ? <PctBadge value={s.commission_pct} /> : null
  const where = [link.seller, s.location, s.price != null ? rp(s.price) : null].filter(Boolean).join(' · ')
  return (
    <div className={cn('grid gap-2 rounded-xl border bg-card p-3', !link.active && 'opacity-60')}>
      <div className="flex items-start gap-2">
        <button type="button" onClick={onPreview} className="shrink-0 cursor-zoom-in overflow-hidden rounded-md" aria-label={t.products.linkPhotoOf(label)}>
          <LinkPhoto link={link} product={product} className="aspect-square size-11 rounded-md" />
        </button>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <span className="line-clamp-2 leading-snug font-medium" title={label}>{label}</span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span className={cn(shopee ? 'text-shopee' : 'text-tiktok')}>{NAMES[link.platform]}</span>
            {where && <span className="truncate">· {where}</span>}
            {!link.active && <span className="text-warn">· {t.products.inactive}</span>}
          </span>
        </div>
        <OpenLinkButton link={link} label={label} />
        {canEdit && (
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" aria-label={`${t.products.moreActions}: ${label}`} className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground md:size-8">
                <MoreHorizontal className="size-4" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-2">
              <LinkActions link={link} product={product} targets={targets} />
            </PopoverContent>
          </Popover>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        {(pctBadge || nums) && (
          <span className="flex flex-wrap items-center gap-x-1.5 tabular-nums">
            {pctBadge}
            {nums}
          </span>
        )}
        {link.posts ? (
          <button
            type="button"
            aria-expanded={open}
            title={t.products.linkVideos(label)}
            onClick={() => setOpen((o) => !o)}
            className="flex min-h-11 items-center gap-1 font-medium whitespace-nowrap text-primary hover:underline md:min-h-8"
          >
            {t.products.usedIn(link.videos ?? link.posts)}
            <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
          </button>
        ) : (
          <span className="flex min-h-11 items-center md:min-h-8">{t.products.neverUsedLink}</span>
        )}
        {link.last_post != null && <span>{fmtDate(link.last_post, { day: 'numeric', month: 'short' })}</span>}
      </div>
      {open && <LinkVideos link={link} productId={product.id} onSeeAll={onSeeAll} />}
    </div>
  )
}

/** A slim table row (name, commission, sold/mo, videos, last used); click it to open the details underneath. */
function LinkRow({ link, product, canEdit, targets, open, onToggle, onPreview, onSeeAll }: { link: ProductLink; product: Product; canEdit: boolean; targets: Product[]; open: boolean; onToggle: () => void; onPreview: () => void; onSeeAll: (f: LinkFilter) => void }) {
  const t = useT()
  const label = linkName(link, t)
  const s = link.stats ?? {}
  const shopee = link.platform === 'shopee'
  const dash = <span className="text-muted-foreground/60">–</span>
  const commission = !shopee ? dash : s.no_offer ? (
    <span className="text-xs text-muted-foreground">{t.products.noOfferShort}</span>
  ) : s.commission == null && s.commission_pct == null ? dash : (
    <span className="grid">
      {s.commission != null ? <span className="font-medium text-ok">{rp(s.commission)}</span> : <PctBadge value={s.commission_pct!} className="justify-self-end" />}
      {s.commission != null && s.commission_pct != null && <PctBadge value={s.commission_pct} className="mt-0.5 justify-self-end text-xs" />}
    </span>
  )
  const d = t.products.detailLabel
  const detail: [string, ReactNode][] = [
    [d.commission, shopee && !s.no_offer && s.commission != null ? <>{rp(s.commission)}{s.commission_pct != null && <> · <PctBadge value={s.commission_pct} /></>}</> : null],
    [d.creators, s.creators != null ? count(s.creators) : null],
    [d.sold_total, s.sold_total != null ? count(s.sold_total) : null],
    [d.rating, ratingText(link)],
    [d.added, fmtDate(link.created, { day: 'numeric', month: 'short', year: '2-digit' })],
    [d.used, [link.posts ? t.products.postsCount(link.posts) : '', accountUseText(link)].filter(Boolean).join(' · ') || t.products.neverUsedLink],
  ]
  return (
    <Fragment>
      <tr className={cn('group cursor-pointer border-b last:border-b-0 hover:bg-foreground/[0.04]', open && 'bg-foreground/[0.03]', !link.active && 'opacity-60')} onClick={onToggle}>
        <td className="max-w-[320px] py-2 pr-3 pl-3">
          <LinkSummary link={link} product={product} compact onPhoto={onPreview} />
        </td>
        <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{commission}</td>
        <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{shopee && s.sold_month != null ? count(s.sold_month) : dash}</td>
        <td className="px-3 py-2 text-right whitespace-nowrap">{link.posts ? t.products.usedIn(link.videos ?? link.posts) : <span className="text-muted-foreground">{t.products.neverUsedLink}</span>}</td>
        <td className="px-3 py-2 text-xs whitespace-nowrap text-muted-foreground">{link.last_post ? fmtDate(link.last_post, { day: 'numeric', month: 'short' }) : t.products.neverUsed}</td>
        <td className="px-2 py-2">
          <button type="button" aria-expanded={open} aria-label={t.products.linkVideos(label)} className="flex size-8 items-center justify-center rounded-md text-muted-foreground group-hover:text-foreground" onClick={(e) => { e.stopPropagation(); onToggle() }}>
            <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
          </button>
        </td>
      </tr>
      {open && (
        <tr className="border-b bg-surface-high/40 last:border-b-0">
          <td colSpan={SLIM_COLS.length + 1} className="px-3 py-3">
            <div className="grid gap-3">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs lg:grid-cols-3">
                {detail.filter(([, v]) => v).map(([k, v]) => (
                  <div key={k} className="flex gap-1.5">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="min-w-0 font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
              <span className="truncate font-mono text-[11px] text-muted-foreground" title={link.url}>
                {shortUrl(link.url)}
                {link.stats_at != null && <span className="font-sans"> · {dataFrom(link.stats_at, t)}</span>}
              </span>
              {link.posts ? <LinkVideos link={link} productId={product.id} onSeeAll={onSeeAll} /> : <p className="text-sm text-muted-foreground">{videoCount(0, t)}</p>}
              <div className="flex flex-wrap items-center gap-1">
                <Button asChild size="sm" variant="secondary">
                  <a href={link.url} target="_blank" rel="noreferrer"><ExternalLink /> {t.products.openLink}</a>
                </Button>
                {canEdit && <LinkActions link={link} product={product} targets={targets} />}
              </div>
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  )
}

/** The link's photo, large, with the shop and a way to open the link. */
function PhotoDialog({ link, product, onClose }: { link: ProductLink; product: Product; onClose: () => void }) {
  const t = useT()
  const label = linkName(link, t)
  const [broken, setBroken] = useState(false)
  const src = link.image && !broken ? link.image : photoUrl(product)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] gap-3 overflow-y-auto p-4 sm:max-w-xl">
        <DialogTitle className="truncate pr-8 text-base">{label}</DialogTitle>
        {src ? (
          <img src={src} alt={t.products.linkPhotoOf(label)} referrerPolicy="no-referrer" onError={() => setBroken(true)} className="max-h-[70dvh] w-full rounded-md bg-muted object-contain" />
        ) : (
          <div className="flex aspect-square items-center justify-center rounded-md bg-muted text-muted-foreground"><ImageOff className="size-8" /></div>
        )}
        {(!link.image || broken) && <p className="text-xs text-muted-foreground">{t.products.noLinkPhoto}</p>}
        <Button asChild variant="secondary" className="w-fit">
          <a href={link.url} target="_blank" rel="noreferrer">
            <ExternalLink /> {t.products.openLink}
          </a>
        </Button>
      </DialogContent>
    </Dialog>
  )
}

function AddLink({ product }: { product: Product }) {
  const t = useT()
  const qc = useQueryClient()
  const [url, setUrl] = useState('')
  const [seller, setSeller] = useState('')
  const platform = linkPlatform(url)
  const add = useMutation({
    mutationFn: () => api.post<Product>(`/api/products/${product.id}/links`, { url: url.trim(), seller: seller.trim() || null }),
    onSuccess: () => {
      toast.success(t.products.linkAdded(NAMES[platform ?? 'shopee']))
      setUrl('')
      setSeller('')
      qc.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const go = () => platform && !add.isPending && add.mutate()
  return (
    <div className="flex flex-wrap gap-2">
      <Input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && go()}
        placeholder={t.products.pasteLink}
        className="h-9 min-w-0 flex-1 basis-64 text-sm"
        aria-label={t.products.addLinkAria(product.name || product.id)}
      />
      {platform === 'tiktok' && (
        <Input value={seller} onChange={(e) => setSeller(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} placeholder={t.products.seller} maxLength={120} className="h-9 w-48 text-sm" aria-label={t.products.seller} />
      )}
      {url.trim() !== '' && (
        <Button size="sm" variant="secondary" className="h-9" disabled={!platform || add.isPending} title={platform ? undefined : t.products.pasteLink} onClick={go}>
          {add.isPending ? <Loader2 className="animate-spin" /> : <Plus />}
          {platform ? t.products.addPlatformLink(NAMES[platform]) : t.products.pasteLink}
        </Button>
      )}
    </div>
  )
}
