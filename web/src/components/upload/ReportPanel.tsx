import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, Copy, ExternalLink, Loader2, Plus, Search, X } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { toast } from 'sonner'
import { Thumb } from '@/components/common'
import { LinkPhoto } from '@/components/products/ProductLinks'
import { CaptionPanel } from '@/components/upload/CaptionPanel'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { api, PLATFORM_NAMES, type LinkStats, type Platform, type PostReport, type Product, type ProductLink, type UploadVideo } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { useT } from '@/lib/i18n'
import { dataFrom } from '@/lib/linkStats'
import { count, pct, rp, shortUrl } from '@/lib/productTable'
import { cn } from '@/lib/utils'
import { accountUseText, defaultLinkSort, findProducts, linkName, linkPlatform, linkSorts, missingPicked, otherProductsOf, sortLinks, videoCount, type LinkSort } from '@/lib/links'

/** Report (or edit, or remove) where a video was posted on one platform: the video's link and
 *  which seller links went into it: the video's product's first, and any other product's (one
 *  video can carry OMG Lipcream and OMG Lipcream Ombre). On TikTok it first asks whether the
 *  video is OK to upload there; "not OK" saves the uploader's notes instead of a post.
 *  Opens on mount; the parent unmounts it to close. */
export function ReportPanel({ video, platform, limit, onClose, onSaved }: { video: UploadVideo; platform: Platform; limit: number | null; onClose: () => void; onSaved: (kind: 'saved' | 'removed') => void }) {
  const t = useT()
  const u = t.upload
  const qc = useQueryClient()
  const name = PLATFORM_NAMES[platform]
  const existing: PostReport | undefined = video.posts[platform]
  const askOk = platform === 'tiktok' // only TikTok reports can say "not OK" (the server agrees)
  // null until the uploader answers; an edit starts from the saved answer
  const [ok, setOk] = useState<boolean | null>(askOk ? (existing ? existing.ok !== false : null) : true)
  const [reason, setReason] = useState(existing?.reason ?? '')
  const [url, setUrl] = useState(existing?.video_url ?? '')
  const [picked, setPicked] = useState<string[]>(existing?.link_ids ?? [])
  const [sort, setSort] = useState<LinkSort>(() => defaultLinkSort(platform))
  const [error, setError] = useState('')
  // Search hits carry no links, so the product comes from the full list (cached, shared with Products).
  const products = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/api/products') })
  const all = products.data ?? []
  const product = all.find((p) => p.id === video.product_id)
  // other products: those whose links the report carries, then the ones added by search
  const [added, setAdded] = useState<string[]>([])
  const [finding, setFinding] = useState(false)
  const [query, setQuery] = useState('')
  const otherIds = [...new Set([...otherProductsOf(picked, video.product_id, all), ...added])]
  const blocks = [product, ...otherIds.map((id) => all.find((p) => p.id === id))].filter((p): p is Product => !!p)
  const linksOf = (p: Product) => sortLinks((p.links ?? []).filter((l) => l.platform === platform && (l.active || picked.includes(l.id))), sort)
  const shown = blocks.flatMap(linksOf)
  // carried links since deleted: ticked, so they can be unticked
  const missing = products.data ? missingPicked(picked, shown.map((l) => l.id), all.flatMap((p) => p.links ?? [])) : []
  const found = findProducts(all, query, blocks.map((p) => p.id), platform)
  const full = limit !== null && picked.length >= limit
  const allLinks = all.flatMap((p) => p.links ?? [])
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
    qc.invalidateQueries({ queryKey: ['job-posts', video.id] }) // the video page's "posted with"
    qc.invalidateQueries({ queryKey: ['link-videos'] })
    onSaved(kind)
    onClose()
  }
  const save = useMutation({
    mutationFn: () =>
      api.put(`/api/jobs/${video.id}/posts/${platform}`, ok === false ? { ok: false, reason: reason.trim() } : { video_url: url.trim(), link_ids: picked }),
    onSuccess: () => done(ok === false ? u.notOkSaved(name) : u.reportSaved(name), 'saved'),
    onError: (e) => setError((e as Error).message),
  })
  const remove = useMutation({
    mutationFn: () => api.del(`/api/jobs/${video.id}/posts/${platform}`),
    onSuccess: () => done(u.reportRemoved(name), 'removed'),
    onError: (e) => setError((e as Error).message),
  })
  const busy = save.isPending || remove.isPending
  const canSave = ok === true ? urlOk : ok === false && reason.trim() !== ''
  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)))

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn('max-h-[92dvh] gap-3 overflow-y-auto sm:max-w-lg', ok === true && 'lg:max-w-5xl')}>
        <DialogHeader>
          <DialogTitle>{existing ? u.editReport(name) : u.reportPost(name)}</DialogTitle>
          <DialogDescription>
            {video.video_id ?? video.id} · {video.product_name ?? u.noProduct}
          </DialogDescription>
        </DialogHeader>
        {askOk && <OkChoice platform={name} ok={ok} disabled={busy} onChange={(v) => (setError(''), setOk(v))} />}
        {ok === false && (
          <label className="grid gap-1.5 text-sm">
            {u.notOkNotes}
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder={u.notOkPlaceholder} rows={4} maxLength={1000} autoFocus disabled={busy} />
            <span className="text-xs text-muted-foreground">{u.notOkHint}</span>
          </label>
        )}
        {ok === true && (
        // desktop: the caption and video link on the left, the seller links beside them
        <div className="grid gap-3 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-6">
        <div className="grid content-start gap-3">
        {video.social && (
          <section className="grid gap-1.5" aria-label={u.caption.of(name)}>
            <p className="text-sm">{u.caption.of(name)}</p>
            <CaptionPanel v={video} only={platform} />
          </section>
        )}
        <label className="grid gap-1 text-sm">
          {u.videoLink}
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={u.pasteVideoLink(name)} inputMode="url" autoFocus={!askOk || !!existing} />
          {url.trim() !== '' && !urlOk && <span className="text-xs text-bad">{u.notPlatformLink(name)}</span>}
        </label>
        </div>
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm">{u.sellerLinks(name)}</p>
            {shown.length > 1 && (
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
          <ul className="grid max-h-[min(28rem,50dvh)] gap-1.5 overflow-y-auto lg:max-h-[min(40rem,62dvh)]">
            {blocks.map((p) => {
              const own = linksOf(p)
              const hide = p.id !== product?.id && !own.some((l) => picked.includes(l.id))
              return (
                <li key={p.id} className="grid gap-1.5">
                  <ProductHead p={p} n={own.length} platform={platform} onHide={hide ? () => setAdded((a) => a.filter((x) => x !== p.id)) : undefined} />
                  {own.length === 0 && <p className="px-1 text-xs text-muted-foreground">{u.noPlatformLinks(name)}</p>}
                  <ul className="grid gap-1.5">
                    {own.map((l) => (
                      <LinkRow key={l.id} l={l} product={p} platform={platform} n={picked.includes(l.id) ? picked.indexOf(l.id) + 1 : 0} disabled={busy || (!picked.includes(l.id) && full)} onToggle={(on) => toggle(l.id, on)} />
                    ))}
                  </ul>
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
          {!products.isLoading && (finding ? (
            <div className="grid gap-1.5 rounded-lg border border-dashed p-2">
              <div className="flex items-center gap-1.5">
                <Search className="size-4 shrink-0 text-muted-foreground" />
                <Input className="h-8" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={u.findProduct} aria-label={u.findProduct} autoFocus />
                <Button variant="ghost" size="icon" className="size-8 shrink-0" aria-label={t.common.cancel} onClick={() => (setFinding(false), setQuery(''))}>
                  <X />
                </Button>
              </div>
              {query.trim() !== '' && found.length === 0 && <p className="px-1 text-xs text-muted-foreground">{u.noProductFound(name)}</p>}
              {found.map((p) => (
                <button key={p.id} type="button" className="rounded-lg text-left hover:bg-foreground/5" onClick={() => (setAdded((a) => [...a, p.id]), setFinding(false), setQuery(''))}>
                  <ProductHead p={p} n={(p.links ?? []).filter((l) => l.platform === platform && l.active).length} platform={platform} />
                </button>
              ))}
            </div>
          ) : (
            <Button variant="outline" size="sm" className="justify-self-start" disabled={busy} onClick={() => setFinding(true)}>
              <Plus /> {u.addFromProduct}
            </Button>
          ))}
        </div>
        </div>
        )}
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
            <Button disabled={busy || !canSave} onClick={() => (setError(''), save.mutate())} title={ok === null ? u.okPick : undefined}>
              {save.isPending && <Loader2 className="animate-spin" />}
              {t.common.save}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** "Is this video OK to upload to TikTok?": two large choices, Yes (posted, report the link) or
 *  No (not posted, write why). */
function OkChoice({ platform, ok, disabled, onChange }: { platform: string; ok: boolean | null; disabled: boolean; onChange: (ok: boolean) => void }) {
  const u = useT().upload
  const opt = 'flex min-h-11 items-center justify-center gap-2 rounded-lg border-2 px-3 text-sm font-semibold transition-colors disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
  return (
    <div className="grid gap-1.5">
      <p id="ok-ask" className="text-sm font-medium">{u.okAsk(platform)}</p>
      <div role="radiogroup" aria-labelledby="ok-ask" className="grid grid-cols-2 gap-2">
        <button type="button" role="radio" aria-checked={ok === true} disabled={disabled} onClick={() => onChange(true)} className={cn(opt, ok === true ? 'border-ok bg-ok/10 text-ok' : 'border-border text-muted-foreground hover:border-ok/60 hover:text-foreground')}>
          <Check className="size-4" /> {u.okYes}
        </button>
        <button type="button" role="radio" aria-checked={ok === false} disabled={disabled} onClick={() => onChange(false)} className={cn(opt, ok === false ? 'border-bad bg-bad/10 text-bad' : 'border-border text-muted-foreground hover:border-bad/60 hover:text-foreground')}>
          <Ban className="size-4" /> {u.okNo}
        </button>
      </div>
    </div>
  )
}

/** A product's row above its links: photo, name, id and how many links it has on the platform;
 *  `onHide` puts away a product added by search that has no picked link. */
function ProductHead({ p, n, platform, onHide }: { p: Product; n: number; platform: Platform; onHide?: () => void }) {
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

/** One seller link to tick, with the Shopee item's own photo (the product's, dashed, until
 *  the helper has read it); `n` is its place in the picked order, 0 when not picked. */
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
          <span className="flex min-w-0 items-start gap-2">
            <span className="line-clamp-2 min-w-0 text-sm leading-snug font-medium" title={label}>{label}</span>
            <span className="ml-auto shrink-0 text-muted-foreground">{videoCount(l.posts, t)}</span>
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
