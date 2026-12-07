import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, ExternalLink, Loader2, RotateCcw, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Thumb } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { api, upload, type Product, type TitleSuggestion } from '@/lib/api'
import { COMFORT_PX, coverFitPx } from '@/lib/coverFit'
import { foldFileName } from '@/lib/filename'
import { useT, type Messages } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export const productLabel = (p: Product, t: Messages) => p.name || t.products.unnamed(p.id)

export const photoUrl = (p: Pick<Product, 'id' | 'has_photo'>, ver = 0) => (p.has_photo ? `/api/products/${p.id}/photo${ver ? `?v=${ver}` : ''}` : null)

/** The product photo, large; replacing it happens from here (or the camera button). */
export function PhotoPreview({ p, ver, open, onClose, onReplace, canEdit }: { p: Product; ver: number; open: boolean; onClose: () => void; onReplace: () => void; canEdit: boolean }) {
  const t = useT()
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] gap-3 overflow-y-auto p-4 sm:max-w-xl">
        <DialogTitle className="truncate pr-8 text-base">{productLabel(p, t)}</DialogTitle>
        {open && <img src={`/api/products/${p.id}/photo?v=${ver}`} alt="" className="max-h-[70dvh] w-full rounded-md object-contain" />}
        <div className="flex gap-2">
          {canEdit && (
            <Button
              variant="secondary"
              onClick={() => {
                onClose()
                onReplace()
              }}
            >
              <Camera /> {t.products.replacePhoto}
            </Button>
          )}
          {p.url && (
            <Button asChild variant="ghost">
              <a href={p.url} target="_blank" rel="noreferrer">
                <ExternalLink /> {t.products.openOnShopee}
              </a>
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Picks a new photo file and uploads it; `ver` changes after each upload so <img> reloads. */
export function usePhotoUpload(p: Product) {
  const t = useT()
  const qc = useQueryClient()
  const [ver, setVer] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const onPhoto = async (f?: File) => {
    if (!f) return
    try {
      await upload(`/api/products/${p.id}/photo`, [f], 'file')
      setVer(Date.now())
      qc.invalidateQueries({ queryKey: ['products'] })
      toast.success(t.products.photoReplaced)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const input = <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
  return { ver, pick: () => fileRef.current?.click(), input }
}

/** Suggested cover titles, one product at a time: pick an option (saved right away), type
 * your own, keep the current title, or ask for new options. On one product's page (`scoped`)
 * it leaves out Stop, which would stop the whole queue. */
export function TitleReview({ products, scoped }: { products: Product[]; scoped?: boolean }) {
  const t = useT()
  const qc = useQueryClient()
  const { data: items = [] } = useQuery({
    queryKey: ['title-suggestions'],
    queryFn: () => api.get<TitleSuggestion[]>('/api/title-suggestions'),
    refetchInterval: (q) => ((q.state.data || []).some((x) => x.state === 'waiting' || x.state === 'working') ? 1500 : false),
  })
  const [own, setOwn] = useState('')
  const byId = new Map(products.map((p) => [p.id, p]))
  const list = items.filter((i) => byId.has(i.id))
  const busy = list.filter((i) => i.state === 'waiting' || i.state === 'working')
  const ready = list.filter((i) => i.state === 'ready')
  const failed = list.filter((i) => i.state === 'failed')
  const cur = ready[0]
  const p = cur ? byId.get(cur.id) : undefined
  useEffect(() => setOwn(''), [cur?.id])
  const set = (r: TitleSuggestion[]) => qc.setQueryData(['title-suggestions'], r)
  const done = useMutation({
    mutationFn: async ({ id, title }: { id: string; title?: string }) => {
      if (title) await api.patch(`/api/products/${id}`, { cover_title: title })
      return api.del<TitleSuggestion[]>(`/api/title-suggestions/${id}`)
    },
    onSuccess: (r) => {
      set(r)
      qc.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const again = useMutation({ mutationFn: (id: string) => api.post<TitleSuggestion[]>('/api/title-suggestions', { ids: [id] }), onSuccess: set })
  const stop = useMutation({ mutationFn: () => api.del<TitleSuggestion[]>('/api/title-suggestions'), onSuccess: set })
  if (!list.length) return null
  const fitOf = (title: string) => {
    const px = coverFitPx(title)
    return px === null ? 'long' : px >= COMFORT_PX ? 'big' : 'small'
  }
  const status = [ready.length ? t.products.toChoose(ready.length) : '', busy.length ? t.products.suggestingOf(list.length - busy.length + 1, list.length) : ''].filter(Boolean).join(' · ')
  return (
    <Card className="border-primary/40">
      <CardContent className="grid gap-3">
        <div className="flex items-center gap-2 text-sm">
          <Sparkles className="size-4 text-primary" />
          <span className="font-medium">{t.products.coverTitles}</span>
          <span className="text-muted-foreground">{status}</span>
          {busy.length > 0 && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
          {!scoped && (
            <button className="ml-auto text-xs text-muted-foreground hover:text-foreground" onClick={() => stop.mutate()}>
              {busy.length ? t.products.stop : t.common.close}
            </button>
          )}
        </div>
        {cur && p ? (
          <div className="flex gap-3">
            {!scoped && <Thumb src={photoUrl(p)} className="aspect-square size-16 shrink-0 self-start rounded-md" />}
            <div className="grid min-w-0 flex-1 gap-2">
              <div className="min-w-0">
                {!scoped && <p className="truncate text-sm font-medium">{productLabel(p, t)}</p>}
                <p className="truncate text-xs text-muted-foreground">{t.products.now(p.cover_title || '–')}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {cur.options.map((o) => (
                  <Button key={o} size="sm" variant="outline" className="h-auto py-1" disabled={done.isPending} onClick={() => done.mutate({ id: cur.id, title: o })}>
                    {o}
                    <span className={cn('text-[10px] font-normal text-muted-foreground', fitOf(o) === 'long' && 'text-warn')}>{t.products.fitTag[fitOf(o)]}</span>
                  </Button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Input
                  value={own}
                  onChange={(e) => setOwn(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && own.trim() && done.mutate({ id: cur.id, title: own.trim() })}
                  placeholder={t.products.ownPlaceholder}
                  maxLength={60}
                  className="h-8 w-56"
                />
                <Button size="sm" variant="secondary" disabled={!own.trim() || done.isPending} onClick={() => done.mutate({ id: cur.id, title: own.trim() })}>
                  {t.products.use}
                </Button>
                <Button size="sm" variant="ghost" disabled={done.isPending} onClick={() => done.mutate({ id: cur.id })}>
                  {t.products.keepCurrent}
                </Button>
                <Button size="sm" variant="ghost" disabled={again.isPending} onClick={() => again.mutate(cur.id)}>
                  <RotateCcw /> {t.products.newOptions}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          busy.length > 0 && <p className="text-xs text-muted-foreground">{t.products.firstOptionsHint}</p>
        )}
        {failed.map((f) => (
          <p key={f.id} className="flex items-center gap-2 text-xs text-warn">
            {productLabel(byId.get(f.id)!, t)}: {f.error || t.products.failed}
            <button className="text-muted-foreground hover:text-foreground" onClick={() => again.mutate(f.id)}>{t.common.retry}</button>
            <button className="text-muted-foreground hover:text-foreground" onClick={() => done.mutate({ id: f.id })}>{t.products.dismiss}</button>
          </p>
        ))}
      </CardContent>
    </Card>
  )
}

/** Opened from one video's page: the title stays the product's (every video of it uses it),
 *  and saving re-renders the covers of its videos that are not posted yet. */
/** POST /api/products/:id/rerender-covers: covers queued, and posted videos left as they are. */
interface Rerendered { queued: number; posted?: number }

export interface CoverTitleJob {
  id: string
  busy: boolean
  onQueued: () => void
}

/** The cover title: type it (with a fit check for the 2-line cover frame), ask for
 *  suggestions, save, and re-render the covers of this product's videos not posted yet (with
 *  `job`, saving does both at once). */
export function CoverTitleEditor({ p, job }: { p: Product; job?: CoverTitleJob }) {
  const t = useT()
  const qc = useQueryClient()
  const [coverTitle, setCoverTitle] = useState(p.cover_title ?? '')
  useEffect(() => setCoverTitle(p.cover_title ?? ''), [p.cover_title])
  const saveCover = useMutation({
    mutationFn: async () => {
      await api.patch(`/api/products/${p.id}`, { cover_title: coverTitle.trim() })
      return job ? api.post<Rerendered>(`/api/products/${p.id}/rerender-covers`) : null
    },
    onSuccess: (r) => {
      toast.success(r ? `${t.products.coverTitleSaved}. ${t.products.coversQueued(r.queued, r.posted ?? 0)}` : t.products.coverTitleSaved)
      qc.invalidateQueries({ queryKey: ['products'] })
      if (r) qc.invalidateQueries({ queryKey: ['jobs'] })
      job?.onQueued()
    },
    onError: (e) => {
      toast.error((e as Error).message)
      qc.invalidateQueries({ queryKey: ['products'] })  // the title may be saved even if the queue failed
    },
  })
  const { data: tq = [] } = useQuery({ queryKey: ['title-suggestions'], queryFn: () => api.get<TitleSuggestion[]>('/api/title-suggestions') })
  const mine = tq.find((x) => x.id === p.id)
  const suggesting = !!mine && (mine.state === 'waiting' || mine.state === 'working')
  const suggest = useMutation({
    mutationFn: () => api.post<TitleSuggestion[]>('/api/title-suggestions', { ids: [p.id] }),
    onSuccess: (r) => qc.setQueryData(['title-suggestions'], r),
    onError: (e) => toast.error((e as Error).message),
  })
  const rerender = useMutation({
    mutationFn: () => api.post<Rerendered>(`/api/products/${p.id}/rerender-covers`),
    onSuccess: (r) => {
      toast.success(t.products.coversQueued(r.queued, r.posted ?? 0))
      qc.invalidateQueries({ queryKey: ['jobs'] })
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const fitPx = coverFitPx(coverTitle.trim() || p.name || '')
  const fit: 'long' | 'big' | 'small' = fitPx === null ? 'long' : fitPx >= COMFORT_PX ? 'big' : 'small'
  return (
    <div className="grid gap-1.5">
      <label className="flex justify-between text-xs text-muted-foreground" htmlFor={`ct-${p.id}`}>
        {t.products.coverTitle}
        <span className={cn(fit === 'long' && 'text-warn')}>{t.products.fit[fit]}</span>
      </label>
      <Textarea
        id={`ct-${p.id}`}
        value={coverTitle}
        onChange={(e) => setCoverTitle(e.target.value.replace(/\n/g, ' '))}
        onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        placeholder={p.name || t.products.coverTitle}
        maxLength={60}
        rows={2}
        className="min-h-0 resize-none py-1.5 text-sm"
      />
      {fit === 'long' && <p className="text-xs text-warn">{t.products.tooLongHint}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" title={t.products.suggestTitle} disabled={suggesting || suggest.isPending} onClick={() => suggest.mutate()}>
          {suggesting ? <Loader2 className="animate-spin" /> : <Sparkles />} {t.products.suggest}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          title={job ? t.products.saveForVideoTip : undefined}
          disabled={!coverTitle.trim() || coverTitle.trim() === (p.cover_title ?? '') || saveCover.isPending || !!job?.busy}
          onClick={() => saveCover.mutate()}
        >
          {saveCover.isPending && <Loader2 className="animate-spin" />} {job ? t.products.saveAndRerender : t.common.save}
        </Button>
        {!job && (
          <Button size="sm" variant="outline" className="ml-auto" title={t.products.rerenderTitle} disabled={rerender.isPending} onClick={() => rerender.mutate()}>
            <RotateCcw /> {t.products.rerenderCovers}
          </Button>
        )}
      </div>
    </div>
  )
}

/** The download name's stem for this product's videos ("<stem>_V0042.mp4"). Empty = from the
 * name. Keyed on the saved value by the caller, so a save elsewhere resets the field. */
export function FileNameField({ p }: { p: Product }) {
  const t = useT()
  const qc = useQueryClient()
  const [v, setV] = useState(p.file_name ?? '')
  const stem = foldFileName(v) || foldFileName(p.name || '') || p.file_stem || ''
  const save = useMutation({
    mutationFn: () => api.patch(`/api/products/${p.id}`, { file_name: v }),
    onSuccess: () => {
      toast.success(t.products.fileNameSaved)
      qc.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const changed = foldFileName(v) !== (p.file_name ?? '')
  return (
    <div className="grid gap-1">
      <label className="text-xs text-muted-foreground" htmlFor={`fn-${p.id}`}>{t.products.fileName}</label>
      <div className="flex gap-2">
        <Input
          id={`fn-${p.id}`}
          value={v}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && changed && save.mutate()}
          placeholder={foldFileName(p.name || '') || t.products.fileNamePlaceholder}
          maxLength={60}
          className="h-8 font-mono text-xs"
        />
        <Button size="sm" variant="secondary" className="h-8 shrink-0" disabled={!changed || save.isPending} onClick={() => save.mutate()}>
          {t.common.save}
        </Button>
      </div>
      <p className="truncate text-xs text-muted-foreground" title={t.products.downloadsTitle}>
        {stem ? t.products.downloadsAs(stem) : t.products.downloadsById}
      </p>
    </div>
  )
}
