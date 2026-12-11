import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, ImageOff, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Segmented } from '@/components/Segmented'
import { SortHead } from '@/components/SortHead'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { jobThumbUrl } from '@/components/common'
import { api, type LinkVideo, type Product, type ProductLink } from '@/lib/api'
import { fmtDate, useT } from '@/lib/i18n'
import { dataFrom } from '@/lib/linkStats'
import { linkName, linkPlatform } from '@/lib/links'
import { canReadAgain, nextLinkSort, parseLinkSort, sortLinkRows, thumbUrl, type LinkCol, type LinkSortState } from '@/lib/linkTable'
import { useCanEditProducts } from '@/lib/me'
import { count, pct, rp, shortUrl } from '@/lib/productTable'
import { cn } from '@/lib/utils'
import { LinkVideosDialog } from './LinkVideosDialog'
import { photoUrl } from './ProductParts'

const NAMES = { shopee: 'Shopee', tiktok: 'TikTok' } as const
const SORT_KEY = 'product.links.sort'
const STAT_COLS: LinkCol[] = ['price', 'commission', 'sold_month', 'creators', 'sold_total', 'rating']
const USE_COLS: LinkCol[] = ['videos', 'last_used', 'added']

type Platform = 'all' | 'shopee' | 'tiktok'


/** A product's seller links as a table: each link's own photo (or the product photo until the
 *  Chrome helper brings one), its Shopee numbers and how often it was used; click a header to
 *  sort. Owners and admins move, remove and add links here. */
export function ProductLinks({ product }: { product: Product }) {
  const t = useT()
  const canEdit = useCanEditProducts()
  // move targets: every product the user sees, whatever account the list is narrowed to; fetched once, only for editors
  const all = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/api/products'), staleTime: 30000, enabled: canEdit })
  const links = product.links ?? []
  const nShopee = links.filter((l) => l.platform === 'shopee').length
  const [platform, setPlatform] = useState<Platform>('all')
  const [sort, setSortState] = useState<LinkSortState>(() => parseLinkSort(localStorage.getItem(SORT_KEY)))
  const onSort = (k: LinkCol) => {
    const n = nextLinkSort(sort, k)
    localStorage.setItem(SORT_KEY, `${n.key}:${n.dir}`)
    setSortState(n)
  }
  const [preview, setPreview] = useState<ProductLink | null>(null)
  const shown = sortLinkRows(platform === 'all' ? links : links.filter((l) => l.platform === platform), sort)
  const update = useUpdateData(product)
  const activeShopee = links.filter((l) => l.platform === 'shopee' && l.active)
  const noData = activeShopee.filter((l) => !l.stats || Object.keys(l.stats).length === 0).length
  const stats = shown.some((l) => l.platform === 'shopee') // TikTok links carry no Shopee numbers
  const cols = [...(stats ? STAT_COLS : []), ...USE_COLS]
  return (
    <div className="grid gap-3">
      {links.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Segmented
            value={platform}
            onChange={setPlatform}
            label={t.products.links}
            className="max-w-xs"
            options={[
              { value: 'all', label: t.products.platformAll(links.length) },
              { value: 'shopee', label: `Shopee (${nShopee})` },
              { value: 'tiktok', label: `TikTok (${links.length - nShopee})` },
            ]}
          />
          {canEdit && activeShopee.length > 0 && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {noData > 0 && <span className="text-xs text-warn">{t.products.linksWithoutData(noData)}</span>}
              <Button size="sm" variant="outline" title={t.products.updateDataTip} disabled={update.isPending} onClick={() => update.mutate(undefined)}>
                {update.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />} {t.products.updateData}
              </Button>
            </div>
          )}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">{t.products.noLinksHere}</p>
      ) : (
        <div className="-mx-4 overflow-x-auto overscroll-x-contain border-y md:mx-0 md:rounded-xl md:border">
          <table className={cn('w-full border-collapse text-sm', stats ? 'min-w-[1040px]' : 'min-w-[560px]')}>
            <thead>
              <tr className="border-b bg-surface-high text-xs text-muted-foreground">
                <SortHead k="shop" sort={sort} onSort={onSort} label={t.products.linkCol.shop} className="sticky left-0 z-10 w-[240px] min-w-[220px] bg-surface-high pl-3" />
                {cols.map((k) => (
                  <SortHead key={k} k={k} sort={sort} onSort={onSort} label={t.products.linkCol[k]} numeric={k !== 'last_used' && k !== 'added'} />
                ))}
                <th className="px-2 text-right font-medium">{canEdit ? t.products.actions : ''}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => (
                <LinkRow key={l.id} link={l} product={product} cols={cols} canEdit={canEdit} targets={all.data ?? []} onPreview={() => setPreview(l)} />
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

/** The link's own photo, or the product photo (dashed) when it has none yet or Shopee's fails. */
export function LinkPhoto({ link, product, className }: { link: ProductLink; product: Product; className?: string }) {
  const t = useT()
  const [broken, setBroken] = useState(false)
  const own = link.image && !broken ? thumbUrl(link.image) : null
  const src = own ?? photoUrl(product)
  if (!src) {
    return (
      <span className={cn('flex items-center justify-center bg-muted text-muted-foreground', className)}>
        <ImageOff className="size-4" />
      </span>
    )
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => own && setBroken(true)}
      title={own ? undefined : t.products.noLinkPhoto}
      className={cn('bg-muted object-cover', !own && 'opacity-60 outline-1 outline-offset-[-1px] outline-dashed outline-border', className)}
    />
  )
}

function LinkRow({ link, product, cols, canEdit, targets, onPreview }: { link: ProductLink; product: Product; cols: LinkCol[]; canEdit: boolean; targets: Product[]; onPreview: () => void }) {
  const t = useT()
  const qc = useQueryClient()
  const others = targets.filter((p) => p.id !== product.id)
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
  const label = linkName(link, t)
  const s = link.stats ?? {}
  const shopee = link.platform === 'shopee'
  const update = useUpdateData(product)
  const canOpen = canReadAgain(link)
  const [videosOpen, setVideosOpen] = useState(false)
  const dash = <span className="text-muted-foreground/60">–</span>
  const cell = (k: LinkCol) => {
    if (!shopee && STAT_COLS.includes(k)) return dash
    switch (k) {
      case 'price': return s.price != null ? rp(s.price) : dash
      case 'commission':
        if (s.no_offer) return <span className="text-xs text-muted-foreground">{t.products.noOfferShort}</span>
        if (s.commission == null && s.commission_pct == null) return dash
        return (
          <span className="grid">
            <span className="font-medium text-ok">{s.commission != null ? rp(s.commission) : pct(s.commission_pct!)}</span>
            {s.commission != null && s.commission_pct != null && <span className="text-xs text-muted-foreground">{pct(s.commission_pct)}</span>}
          </span>
        )
      case 'sold_month': return s.sold_month != null ? count(s.sold_month) : dash
      case 'creators': return s.creators != null ? <span className="text-warn">{count(s.creators)}</span> : dash
      case 'sold_total': return s.sold_total != null ? count(s.sold_total) : dash
      case 'rating': return s.rating != null ? `★ ${s.rating.toFixed(1)}` : dash
      case 'videos':
        return link.posts ? (
          <LinkVideosCell link={link} label={label} onOpen={() => setVideosOpen(true)} />
        ) : (
          <span className="text-muted-foreground">0</span>
        )
      case 'last_used': return link.last_post ? fmtDate(link.last_post, { day: 'numeric', month: 'short' }) : <span className="text-muted-foreground">{t.products.neverUsed}</span>
      case 'added': return fmtDate(link.created, { day: 'numeric', month: 'short', year: '2-digit' })
      default: return dash
    }
  }
  return (
    <tr className={cn('group border-b last:border-b-0 hover:bg-foreground/[0.04]', !link.active && 'opacity-60')}>
      <td className="sticky left-0 z-10 w-[240px] min-w-[220px] max-w-[260px] bg-card py-2 pr-3 pl-3 group-hover:bg-[color-mix(in_oklab,var(--card),var(--foreground)_4%)]">
        <div className="flex items-center gap-2.5">
          {videosOpen && <LinkVideosDialog linkId={link.id} label={label} productId={product.id} onClose={() => setVideosOpen(false)} />}
          <button type="button" onClick={onPreview} className="shrink-0 cursor-zoom-in overflow-hidden rounded-md" aria-label={t.products.linkPhotoOf(label)}>
            <LinkPhoto link={link} product={product} className="aspect-square size-11 rounded-md" />
          </button>
          <div className="grid min-w-0 gap-0.5">
            <a href={link.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-start gap-1 font-medium hover:text-primary hover:underline" title={label}>
              <span className="line-clamp-2 min-w-0 leading-snug">{label}</span>
              <ExternalLink className="mt-1 size-3 shrink-0 text-muted-foreground" />
            </a>
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
              <span className={cn(shopee ? 'text-shopee' : 'text-tiktok')}>{NAMES[link.platform]}</span>
              {s.location && <span className="truncate">· {s.location}</span>}
              {!link.active && <span className="text-warn">· {t.products.inactive}</span>}
            </span>
            <span className="truncate font-mono text-[11px] text-muted-foreground" title={link.url}>
              {shortUrl(link.url)}
              {link.stats_at != null && <span className="font-sans"> · {dataFrom(link.stats_at, t)}</span>}
            </span>
          </div>
        </div>
      </td>
      {cols.map((k) => (
        <td key={k} className={cn('px-3 py-2 tabular-nums whitespace-nowrap', k === 'last_used' || k === 'added' ? 'text-xs text-muted-foreground' : 'text-right')}>
          {cell(k)}
        </td>
      ))}
      <td className="px-2 py-2">
        {canEdit && (
          <div className="flex items-center justify-end gap-1">
            {shopee && (
              <button
                type="button"
                className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
                title={canOpen ? t.products.updateLinkTip : t.products.updateLinkNoIds}
                aria-label={t.products.updateLinkAria(label)}
                disabled={!canOpen || !link.active || update.isPending}
                onClick={() => update.mutate([link.id])}
              >
                {update.isPending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              </button>
            )}
            <select
              className="h-8 w-28 rounded-md border bg-background px-1 text-xs"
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
              className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-bad"
              title={t.products.removeLinkTitle}
              aria-label={t.products.removeLinkAria(label)}
              disabled={remove.isPending}
              onClick={() => confirm(t.products.removeLinkAsk(NAMES[link.platform], label, product.name || product.id)) && remove.mutate()}
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        )}
      </td>
    </tr>
  )
}

/** A link's posted videos: up to four tiny thumbnails, then "used in n videos" opening the full list. */
function LinkVideosCell({ link, label, onOpen }: { link: ProductLink; label: string; onOpen: () => void }) {
  const t = useT()
  const q = useQuery({ queryKey: ['link-videos', link.id], queryFn: () => api.get<LinkVideo[]>(`/api/links/${link.id}/videos`) })
  return (
    <button type="button" className="flex min-h-11 items-center justify-end gap-2 font-medium whitespace-nowrap text-primary hover:underline md:min-h-0" onClick={onOpen} title={t.products.linkVideos(label)}>
      {q.data && q.data.length > 0 && (
        <span className="flex gap-0.5">
          {q.data.slice(0, 4).map((v) => {
            const src = jobThumbUrl({ id: v.job_id, n_thumbs: v.n_thumbs, chosen_thumb: v.chosen_thumb, updated: v.updated })
            return src ? <img key={v.job_id} src={src} alt="" loading="lazy" className="aspect-[9/16] w-4 rounded-sm bg-muted object-cover" /> : <span key={v.job_id} className="aspect-[9/16] w-4 rounded-sm bg-muted" />
          })}
        </span>
      )}
      {t.products.usedIn(link.posts ?? 0)}
    </button>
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
