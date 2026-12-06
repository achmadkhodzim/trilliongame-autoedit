import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, type LinkStats, type Platform, type PostReport, type Product, type ProductLink, type UploadVideo } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { dataFrom, statLine } from '@/lib/linkStats'
import { linkPlatform, linkSorts, missingPicked, sortLinks, videoCount, type LinkSort } from '@/lib/links'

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
          {limit !== null && <p className="text-xs text-muted-foreground">{u.allowsLinks(name, limit)}</p>}
          {products.isLoading && <p className="text-xs text-muted-foreground">{t.common.loading}</p>}
          {!products.isLoading && links.length === 0 && missing.length === 0 && <p className="text-xs text-muted-foreground">{u.noPlatformLinks(name)}</p>}
          <ul className="grid max-h-64 gap-1 overflow-y-auto">
            {links.map((l) => {
              const on = picked.includes(l.id)
              const label = l.seller || (l.item_id ? u.item(l.item_id) : u.noSeller)
              return (
                <li key={l.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-xs has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
                    <input type="checkbox" checked={on} disabled={busy || (!on && full)} onChange={(e) => toggle(l.id, e.target.checked)} />
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate" title={l.url}>{label}{l.stats?.location ? ` · ${l.stats.location}` : ''}</span>
                      {l.stats && <StatLines link={l} stats={l.stats} />}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{videoCount(l.posts, t)}</span>
                    <a href={l.url} target="_blank" rel="noreferrer" aria-label={u.openName(label)} className="shrink-0 text-muted-foreground hover:text-primary" onClick={(e) => e.stopPropagation()}>
                      <ExternalLink className="size-3" />
                    </a>
                  </label>
                </li>
              )
            })}
            {missing.map((m) => (
              <li key={m.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed px-2 py-1.5 text-xs has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
                  <input type="checkbox" checked disabled={busy} onChange={() => toggle(m.id, false)} />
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

/** Numbers under a seller link: commission and sales, creators in the warning colour (more
 *  creators, more competition), and how old the numbers are. */
function StatLines({ link, stats }: { link: ProductLink; stats: LinkStats }) {
  const t = useT()
  const line = statLine({ ...stats, creators: undefined }, t)
  const creators = stats.creators === undefined ? '' : statLine({ creators: stats.creators }, t)
  return (
    <>
      {(line || creators) && (
        <span className="text-[11px] text-muted-foreground">
          {line}
          {line && creators && ' · '}
          {creators && <span className="text-warn">{creators}</span>}
        </span>
      )}
      {link.stats_at != null && <span className="text-[10px] text-muted-foreground/70">{dataFrom(link.stats_at, t)}</span>}
    </>
  )
}