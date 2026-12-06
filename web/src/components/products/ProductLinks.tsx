import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ExternalLink, Loader2, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, type Product, type ProductLink } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { extraLine, statLine } from '@/lib/linkStats'
import { linkPlatform, linkSorts, sortLinks, splitLinks, videoCount, type LinkSort } from '@/lib/links'
import { useCanEditProducts } from '@/lib/me'
import { cn } from '@/lib/utils'

const NAMES = { shopee: 'Shopee', tiktok: 'TikTok' } as const

/** A product's seller links in a Shopee list and a TikTok list: open, move to another
 *  product, remove; one field to add a link of either kind. `compact` (list view) starts
 *  folded to a one-line summary. */
export function ProductLinks({ product, compact }: { product: Product; compact?: boolean }) {
  const t = useT()
  const canEdit = useCanEditProducts()
  const [open, setOpen] = useState(!compact)
  const [sort, setSort] = useState<LinkSort>('fewest')
  const links = product.links ?? []
  const { shopee, tiktok } = splitLinks(links)
  if (!open) {
    return (
      <button className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => setOpen(true)} aria-expanded={false}>
        {t.products.linkSummary(shopee.length, tiktok.length)}
        <ChevronDown className="size-3" />
      </button>
    )
  }
  return (
    <div className="grid gap-2">
      {compact && (
        <button className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => setOpen(false)} aria-expanded>
          {t.products.links} <ChevronDown className="size-3 rotate-180" />
        </button>
      )}
      {links.length > 1 && (
        <label className="flex w-fit items-center gap-1.5 text-[11px] text-muted-foreground">
          {t.products.sortBy}
          <select className="h-7 rounded-md border bg-background px-1 text-[11px] text-foreground" value={sort} onChange={(e) => setSort(e.target.value as LinkSort)}>
            {linkSorts(t).map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </label>
      )}
      <LinkList title={t.products.shopeeLinks} links={sortLinks(shopee, sort)} product={product} canEdit={canEdit} />
      <LinkList title={t.products.tiktokLinks} links={sortLinks(tiktok, sort)} product={product} canEdit={canEdit} />
      {canEdit && <AddLink product={product} />}
    </div>
  )
}

function LinkList({ title, links, product, canEdit }: { title: string; links: ProductLink[]; product: Product; canEdit: boolean }) {
  const t = useT()
  return (
    <div className="grid gap-1">
      <p className="text-[11px] text-muted-foreground">{title}{links.length ? ` (${links.length})` : ''}</p>
      {links.length === 0 ? (
        <p className="text-xs text-muted-foreground/70">{t.products.noneYet}</p>
      ) : (
        <ul className="grid gap-1">
          {links.map((l) => <LinkRow key={l.id} link={l} product={product} canEdit={canEdit} />)}
        </ul>
      )}
    </div>
  )
}

function LinkRow({ link, product, canEdit }: { link: ProductLink; product: Product; canEdit: boolean }) {
  const t = useT()
  const qc = useQueryClient()
  const others = (qc.getQueryData<Product[]>(['products']) ?? []).filter((p) => p.id !== product.id)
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
  const label = link.seller || (link.item_id ? t.products.item(link.item_id) : t.products.noSeller)
  const stats = link.stats
  const lines = stats ? [statLine(stats, t), extraLine(stats, t)].filter(Boolean) : []
  return (
    <li className={cn('grid gap-0.5 rounded-md border px-2 py-1 text-xs', !link.active && 'opacity-60')}>
      <div className="flex items-center gap-1">
      <a href={link.url} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-center gap-1 hover:text-primary" title={link.url}>
        <span className="truncate">{label}</span>
        <ExternalLink className="size-3 shrink-0" />
      </a>
      <span className="shrink-0 text-[10px] text-muted-foreground">{videoCount(link.posts, t)}</span>
      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{link.id}</span>
      {canEdit && (
      <>
      <select
        className="h-7 w-24 shrink-0 rounded-md border bg-background px-1 text-[11px]"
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
        className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-bad"
        title={t.products.removeLinkTitle}
        aria-label={t.products.removeLinkAria(label)}
        disabled={remove.isPending}
        onClick={() => confirm(t.products.removeLinkAsk(NAMES[link.platform], label, product.name || product.id)) && remove.mutate()}
      >
        <Trash2 className="size-3.5" />
      </button>
      </>
      )}
      </div>
      {lines.map((s) => (
        <p key={s} className="text-[11px] text-muted-foreground">{s}</p>
      ))}
    </li>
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
    <div className="grid gap-1">
      <Input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && go()}
        placeholder={t.products.pasteLink}
        className="h-8 text-xs"
        aria-label={t.products.addLinkAria(product.name || product.id)}
      />
      {platform === 'tiktok' && (
        <Input value={seller} onChange={(e) => setSeller(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} placeholder={t.products.seller} maxLength={120} className="h-8 text-xs" aria-label={t.products.seller} />
      )}
      {url.trim() !== '' && (
        <Button size="sm" variant="secondary" className="h-8" disabled={!platform || add.isPending} title={platform ? undefined : t.products.pasteLink} onClick={go}>
          {add.isPending ? <Loader2 className="animate-spin" /> : <Plus />}
          {platform ? t.products.addPlatformLink(NAMES[platform]) : t.products.pasteLink}
        </Button>
      )}
    </div>
  )
}
