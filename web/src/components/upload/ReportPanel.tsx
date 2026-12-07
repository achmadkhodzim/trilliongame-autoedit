import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, ExternalLink, Loader2 } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { toast } from 'sonner'
import { Thumb } from '@/components/common'
import { CaptionPanel } from '@/components/upload/CaptionPanel'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, type LinkStats, type Platform, type PostReport, type Product, type ProductLink, type UploadVideo } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { useT } from '@/lib/i18n'
import { dataFrom } from '@/lib/linkStats'
import { count, pct, rp, shortUrl } from '@/lib/productTable'
import { cn } from '@/lib/utils'
import { accountUseText, linkPlatform, linkSorts, missingPicked, sameAccountUses, sortLinks, videoCount, type LinkSort } from '@/lib/links'

export const PLATFORM_NAMES: Record<Platform, string> = { shopee: 'Shopee', tiktok: 'TikTok' }

/** Report (or edit, or remove) where a video was posted on one platform: the video's link and
 *  which of the product's seller links went into it. Opens on mount; the parent unmounts it to close. */
export function ReportPanel({ video, platform, limit, onClose, onSaved }: { video: UploadVideo; platform: Platform; limit: number | null; onClose: () => void; onSaved: (kind: 'saved' | 'removed') => void }) {
  const t = useT()
  const u = t.upload
  const qc = useQueryClient()
  const name = PLATFORM_NAMES[platform]
  const existing: PostReport | undefined = video.posts[platform]
  const [url, setUrl] = useState(existing?.video_url ?? '')
  const [picked, setPicked] = useState<string[]>(existing?.link_ids ?? [])
  const [sort, setSort] = useState<LinkSort>('fewest')
  const [error, setError] = useState('')
  // Search hits carry no links, so the product comes from the full list (cached, shared with Products).
  const products = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/api/products') })
  const product = (products.data ?? []).find((p) => p.id === video.product_id)
  const links = sortLinks((product?.links ?? []).filter((l) => l.platform === platform && (l.active || picked.includes(l.id))), sort)
  // carried links since moved to another product or deleted: ticked, so they can be unticked
  const missing = products.data ? missingPicked(picked, links.map((l) => l.id), products.data.flatMap((p) => p.links ?? [])) : []
  const full = limit !== null && picked.length >= limit
  const allLinks = (products.data ?? []).flatMap((p) => p.links ?? [])
  const pickedUrls = picked.map((id) => allLinks.find((l) => l.id === id)?.url).filter((u): u is string => !!u)
  const canCopy = pickedUrls.length > 0 // from the first picked link, not only at the limit
  const [copied, setCopied] = useState(false)
  const copy = async (e: MouseEvent<HTMLButtonElement>) => {
    const ok = await copyText(pickedUrls.join('\n'), e.currentTarget.closest<HTMLElement>('[role=dialog]'))
    if (!ok) return void toast.error(u.copyFailed)
    toast.success(u.linksCopied(pickedUrls.length))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  const urlOk = linkPlatform(url) === platform

  const done = (msg: string, kind: 'saved' | 'removed') => {
    toast.success(msg)
    qc.invalidateQueries({ queryKey: ['products'] }) // the link counts changed
    onSaved(kind)
    onClose()
  }
  const save = useMutation({
    mutationFn: () => api.put(`/api/jobs/${video.id}/posts/${platform}`, { video_url: url.trim(), link_ids: picked }),
    onSuccess: () => done(u.reportSaved(name), 'saved'),
    onError: (e) => setError((e as Error).message),
  })
  const remove = useMutation({
    mutationFn: () => api.del(`/api/jobs/${video.id}/posts/${platform}`),
    onSuccess: () => done(u.reportRemoved(name), 'removed'),
    onError: (e) => setError((e as Error).message),
  })
  const busy = save.isPending || remove.isPending
  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)))

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92dvh] gap-3 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{existing ? u.editReport(name) : u.reportPost(name)}</DialogTitle>
          <DialogDescription>
            {video.video_id ?? video.id} · {video.product_name ?? u.noProduct}
          </DialogDescription>
        </DialogHeader>
        {video.social && (
          <section className="grid gap-1.5" aria-label={u.caption.of(name)}>
            <p className="text-sm">{u.caption.of(name)}</p>
            <CaptionPanel v={video} only={platform} />
          </section>
        )}
        <label className="grid gap-1 text-sm">
          {u.videoLink}
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={u.pasteVideoLink(name)} inputMode="url" autoFocus />
          {url.trim() !== '' && !urlOk && <span className="text-xs text-bad">{u.notPlatformLink(name)}</span>}
        </label>
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm">{u.sellerLinks(name)}</p>
            {links.length > 1 && (
              <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                {u.sort}
                <select className="h-7 rounded-md border bg-background px-1 text-[11px] text-foreground" value={sort} onChange={(e) => setSort(e.target.value as LinkSort)}>
                  {linkSorts(t).map((s) => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {product && (
            <div className="flex items-center gap-2.5 rounded-lg bg-surface-high p-2">
              <Thumb src={product.has_photo ? `/api/products/${product.id}/photo` : null} className="aspect-square size-10 shrink-0 rounded-md" />
              <span className="grid min-w-0">
                <span className="truncate text-sm font-medium">{product.name || product.id}</span>
                <span className="truncate text-xs text-muted-foreground">{[product.id, platform === 'shopee' ? u.shopeeLinksOf(links.length) : u.nLinks(links.length)].join(' · ')}</span>
              </span>
            </div>
          )}
          <div className={cn('flex min-h-9 flex-wrap items-center gap-2 rounded-lg text-xs', canCopy && 'bg-secondary py-1.5 pr-1.5 pl-3 text-secondary-foreground')}>
            <span className={cn(!canCopy && 'text-muted-foreground')}>
              {limit !== null ? `${u.pickedOf(picked.length, limit)} · ${u.allowsLinks(name, limit)}` : u.picked(picked.length)}
            </span>
            {canCopy && (
              <Button size="sm" className="ml-auto" onClick={copy} title={u.copyTip}>
                {copied ? <Check /> : <Copy />} {copied ? t.common.copied : u.copyLinks(pickedUrls.length)}
              </Button>
            )}
          </div>
          {picked.length > 0 && <p className="text-[11px] text-muted-foreground">{u.orderHint(name)}</p>}
          {products.isLoading && <p className="text-xs text-muted-foreground">{t.common.loading}</p>}
          {!products.isLoading && links.length === 0 && missing.length === 0 && <p className="text-xs text-muted-foreground">{u.noPlatformLinks(name)}</p>}
          <ul className="grid max-h-[min(24rem,45dvh)] gap-1.5 overflow-y-auto">
            {links.map((l) => {
              const on = picked.includes(l.id)
              const label = l.seller || (l.item_id ? u.item(l.item_id) : u.noSeller)
              const mine = sameAccountUses(l, video.account_id, !!existing?.link_ids.includes(l.id))
              const byAccount = accountUseText(l)
              return (
                <li key={l.id}>
                  <label className={cn('relative flex cursor-pointer items-start gap-2.5 rounded-lg border px-2.5 py-2 text-xs has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50', on && 'border-primary/60 bg-secondary/40')}>
                    <input type="checkbox" className="peer sr-only" checked={on} disabled={busy || (!on && full)} onChange={(e) => toggle(l.id, e.target.checked)} />
                    <OrderBox n={on ? picked.indexOf(l.id) + 1 : 0} />
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="truncate text-sm font-medium">{label}</span>
                        <span className="ml-auto shrink-0 text-muted-foreground">{videoCount(l.posts, t)}</span>
                      </span>
                      {byAccount && <span className="truncate text-muted-foreground">{u.postedBy(byAccount)}</span>}
                      {mine > 0 && <span className="font-medium text-warn">{u.sameAccountUsed(video.account_name ?? '', mine)}</span>}
                      {platform === 'shopee' && <LinkFacts link={l} stats={l.stats ?? null} />}
                      <span className="truncate font-mono text-[11px] text-muted-foreground" title={l.url}>{shortUrl(l.url)}</span>
                    </span>
                    <a href={l.url} target="_blank" rel="noreferrer" aria-label={u.openName(label)} title={u.openName(label)} className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/8 hover:text-primary" onClick={(e) => e.stopPropagation()}>
                      <ExternalLink className="size-3.5" />
                    </a>
                  </label>
                </li>
              )
            })}
            {missing.map((m) => (
              <li key={m.id}>
                <label className="relative flex cursor-pointer items-center gap-2 rounded-md border border-dashed px-2 py-1.5 text-xs has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
                  <input type="checkbox" className="peer sr-only" checked disabled={busy} onChange={() => toggle(m.id, false)} />
                  <OrderBox n={picked.indexOf(m.id) + 1} />
                  <span className="min-w-0 flex-1 truncate text-muted-foreground" title={m.url ?? m.id}>
                    {u.removedLink(m.url ?? m.id)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
        {error && <p className="text-sm text-bad" role="alert">{error}</p>}
        <DialogFooter className="gap-2 sm:justify-between">
          {existing ? (
            <Button variant="outline" disabled={busy} onClick={() => confirm(u.removeAsk(name, video.video_id ?? video.id)) && remove.mutate()}>
              {remove.isPending && <Loader2 className="animate-spin" />}
              {u.removeReport}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              {t.common.cancel}
            </Button>
            <Button disabled={busy || !urlOk} onClick={() => (setError(''), save.mutate())}>
              {save.isPending && <Loader2 className="animate-spin" />}
              {t.common.save}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The tick of a seller link: its place in the picked order (1, 2, 3…), which is the order the
 *  links go into the post (Shopee's basket order); an empty box when not picked. */
function OrderBox({ n }: { n: number }) {
  return (
    <span aria-hidden className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border-2 text-[11px] font-bold tabular-nums peer-focus-visible:ring-2 peer-focus-visible:ring-ring', n ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/50 bg-background')}>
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
