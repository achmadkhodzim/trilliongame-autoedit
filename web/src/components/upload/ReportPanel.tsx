import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, Copy, ExternalLink, Loader2, Pencil, Plus, Search, X } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { toast } from 'sonner'
import { CaptionPanel } from '@/components/upload/CaptionPanel'
import { LinkPicker, OrderBox, ProductHead } from '@/components/upload/LinkPicker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { api, PLATFORM_NAMES, type Platform, type PostReport, type Product, type UploadVideo } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { suggestedPicks } from '@/lib/linkPicker'
import { findProducts, linkPlatform, missingPicked, otherProductsOf } from '@/lib/links'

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
  const savedUrl = existing?.ok !== false ? existing?.video_url?.trim() || null : null
  const [editingUrl, setEditingUrl] = useState(false)
  const [picked, setPicked] = useState<string[]>(existing?.link_ids ?? [])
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
  const shown = blocks.flatMap((p) => (p.links ?? []).filter((l) => l.platform === platform && (l.active || picked.includes(l.id))))
  // carried links since deleted: ticked, so they can be unticked
  const missing = products.data ? missingPicked(picked, shown.map((l) => l.id), all.flatMap((p) => p.links ?? [])) : []
  const found = findProducts(all, query, blocks.map((p) => p.id), platform)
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
    qc.invalidateQueries({ queryKey: ['sellers'] }) // the posted counts changed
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
  // "Use these": suggestions first, then the kept picks of other products and removed links, cut at the limit
  const ownIds = new Set((product?.links ?? []).map((l) => l.id))
  const useSuggested = (ids: string[]) => setPicked((p) => suggestedPicks(p, ids, ownIds, limit))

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
        <div className="grid min-w-0 content-start gap-3">
        {video.social && (
          <section className="grid gap-1.5" aria-label={u.caption.of(name)}>
            <p className="text-sm">{u.caption.of(name)}</p>
            <CaptionPanel v={video} only={platform} />
          </section>
        )}
        {savedUrl && !editingUrl ? (
          // a reported link opens; "Change link" swaps it for the input
          <div className="grid min-w-0 gap-1 text-sm">
            {u.videoLink}
            <div className="flex min-w-0 items-center gap-2">
              <a href={savedUrl} target="_blank" rel="noreferrer" title={u.openVideo(name)} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md border px-3 text-primary hover:bg-foreground/5 md:min-h-9">
                <ExternalLink className="size-4 shrink-0" />
                <span className="truncate underline-offset-2 hover:underline">{savedUrl}</span>
              </a>
              <Button variant="outline" className="min-h-11 shrink-0 md:min-h-9" disabled={busy} onClick={() => setEditingUrl(true)}>
                <Pencil /> {u.changeVideoLink}
              </Button>
            </div>
          </div>
        ) : (
        <label className="grid gap-1 text-sm">
          {u.videoLink}
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={u.pasteVideoLink(name)} inputMode="url" autoFocus={!askOk || !!existing} />
          {url.trim() !== '' && !urlOk && <span className="text-xs text-bad">{u.notPlatformLink(name)}</span>}
        </label>
        )}
        </div>
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm">{u.sellerLinks(name)}</p>
            {!products.isLoading && !finding && (
              <Button variant="outline" size="sm" className="min-h-11 md:min-h-8" disabled={busy} onClick={() => setFinding(true)}>
                <Plus /> {u.addFromProduct}
              </Button>
            )}
          </div>
          {!products.isLoading && finding && (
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
          <div className="relative grid max-h-[min(28rem,50dvh)] gap-1.5 overflow-y-auto lg:max-h-[min(40rem,62dvh)]">
            <LinkPicker
              product={product}
              others={blocks.slice(product ? 1 : 0)}
              platform={platform}
              picked={picked}
              limit={limit}
              busy={busy}
              onToggle={toggle}
              onUseSuggested={useSuggested}
              onHideOther={(pid) => setAdded((a) => a.filter((x) => x !== pid))}
            />
            <ul className="grid gap-1.5 empty:hidden">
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
