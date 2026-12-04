import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, CheckCircle2, CircleAlert, CircleDashed, ExternalLink, LayoutGrid, List, Loader2, Package, Pencil, Plus, RotateCcw, Sparkles, Trash2, XCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Empty, Page, PageHeader, Thumb } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Progress } from '@/components/ui/progress'
import { api, upload, type Product, type ProductImport, type ShopeeHelper } from '@/lib/api'
import { COMFORT_PX, coverFitPx } from '@/lib/coverFit'
import { cn } from '@/lib/utils'

/** Every http(s) link in pasted text, in order, without duplicates. */
function parseLinks(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>"']+/g) || []
  return [...new Set(found.map((u) => u.replace(/[),.;]+$/, '')))]
}

const label = (p: Product) => p.name || `Unnamed product ${p.id}`

export default function Products() {
  const qc = useQueryClient()
  const { data: products = [], isLoading } = useQuery({
    queryKey: ['products'],
    queryFn: () => api.get<Product[]>('/api/products'),
  })
  // Links are added on the server one by one; this list survives leaving the page.
  const imp = useQuery({
    queryKey: ['product-imports'],
    queryFn: () => api.get<ProductImport[]>('/api/product-imports'),
    refetchInterval: (q) => ((q.state.data || []).some((x) => x.state === 'waiting' || x.state === 'adding') ? 1500 : false),
  })
  const rows = imp.data || []
  const nAdded = rows.filter((x) => x.state === 'added').length
  useEffect(() => {
    if (nAdded) qc.invalidateQueries({ queryKey: ['products'] })
  }, [nAdded, qc])
  const [text, setText] = useState('')
  const [view, setViewState] = useState<'grid' | 'list'>(() => (localStorage.getItem('products.view') === 'list' ? 'list' : 'grid'))
  const setView = (v: 'grid' | 'list') => {
    localStorage.setItem('products.view', v)
    setViewState(v)
  }
  const links = parseLinks(text)
  const busy = rows.some((x) => x.state === 'waiting' || x.state === 'adding')
  const done = rows.filter((x) => x.state === 'added' || x.state === 'failed').length
  const queue = useMutation({
    mutationFn: (urls: string[]) => api.post<ProductImport[]>('/api/product-imports', { urls }),
    onSuccess: (r) => qc.setQueryData(['product-imports'], r),
    onError: (e) => toast.error((e as Error).message),
  })
  const clear = useMutation({
    mutationFn: () => api.del<ProductImport[]>('/api/product-imports'),
    onSuccess: (r) => qc.setQueryData(['product-imports'], r),
  })

  return (
    <>
      <PageHeader className="max-w-7xl" title="Products" sub="Your Shopee products: name + photo used to find the product in videos" />
      <Page className="grid max-w-7xl gap-4">
        <ChromeHelper incomplete={products.filter((p) => p.incomplete).length} />
        <Card>
          <CardContent className="grid gap-2">
            <Textarea
              placeholder={'Paste Shopee product links, one per line (or several at once)'}
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={2}
              className="max-h-48"
            />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">
                {links.length > 1 ? `${links.length} links found` : links.length === 1 ? '1 link' : text.trim() ? 'No link found in the text' : 'Name and photo are read from each link. You can leave this page while they are added.'}
              </span>
              <Button
                className="ml-auto"
                disabled={!links.length || queue.isPending}
                onClick={() => {
                  queue.mutate(links)
                  setText('')
                }}
              >
                {queue.isPending ? <Loader2 className="animate-spin" /> : <Plus />} {links.length > 1 ? `Add ${links.length} products` : 'Add'}
              </Button>
            </div>
            {rows.length > 0 && (
              <div className="grid gap-1.5 rounded-md border p-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{busy ? `Adding ${Math.min(done + 1, rows.length)} of ${rows.length}…` : `Added ${nAdded} of ${rows.length}`}</span>
                  {!busy && (
                    <button className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => clear.mutate()}>
                      Clear
                    </button>
                  )}
                </div>
                {busy && <Progress value={(done / rows.length) * 100} className="h-1" />}
                <ul className="grid max-h-60 gap-1 overflow-y-auto">
                  {rows.map((x) => (
                    <li key={x.url} className="flex items-center gap-2">
                      {x.state === 'added' ? (
                        x.incomplete ? <CircleAlert className="size-3.5 shrink-0 text-amber-400" /> : <CheckCircle2 className="size-3.5 shrink-0 text-ok" />
                      ) : x.state === 'failed' ? (
                        <XCircle className="size-3.5 shrink-0 text-bad" />
                      ) : x.state === 'adding' ? (
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-run" />
                      ) : (
                        <CircleDashed className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span className={cn('min-w-0 flex-1 truncate', x.state === 'added' ? 'text-foreground' : 'text-muted-foreground')} title={x.error || x.url}>
                        {x.state === 'added'
                          ? x.incomplete
                            ? `${x.name || `Product ${x.id}`} · needs name and photo`
                            : x.name
                          : x.state === 'failed'
                            ? `${x.url} · ${x.error}`
                            : x.url}
                      </span>
                      {x.state === 'failed' && (
                        <button className="flex items-center gap-1 text-primary hover:underline" onClick={() => queue.mutate([x.url])}>
                          <RotateCcw className="size-3" /> Retry
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>

        {!isLoading && products.length === 0 && (
          <Empty icon={<Package className="size-8" />} title="No products yet">
            <p className="text-sm text-muted-foreground">Paste Shopee links above. Name and photo are read from each link.</p>
          </Empty>
        )}
        {products.length > 0 && (
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">{products.length} products</span>
            <div className="flex rounded-md border p-0.5">
              {([['grid', LayoutGrid, 'Grid view'], ['list', List, 'List view']] as const).map(([v, Icon, label]) => (
                <button key={v} onClick={() => setView(v)} title={label} aria-label={label} className={cn('rounded px-2 py-1 text-muted-foreground', view === v && 'bg-accent text-foreground')}>
                  <Icon className="size-4" />
                </button>
              ))}
            </div>
          </div>
        )}
        {view === 'grid' ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {products.map((p) => (
              <ProductCard key={p.id} p={p} />
            ))}
          </div>
        ) : (
          products.length > 0 && (
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {products.map((p) => (
                <ProductRow key={p.id} p={p} />
              ))}
            </ul>
          )
        )}
      </Page>
    </>
  )
}

/** The product photo, large; replacing it happens from here (or the camera button). */
function PhotoPreview({ p, ver, open, onClose, onReplace }: { p: Product; ver: number; open: boolean; onClose: () => void; onReplace: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] gap-3 overflow-y-auto p-4 sm:max-w-xl">
        <DialogTitle className="truncate pr-8 text-base">{label(p)}</DialogTitle>
        {open && <img src={`/api/products/${p.id}/photo?v=${ver}`} alt="" className="max-h-[70dvh] w-full rounded-md object-contain" />}
        <div className="flex gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              onClose()
              onReplace()
            }}
          >
            <Camera /> Replace photo
          </Button>
          {p.url && (
            <Button asChild variant="ghost">
              <a href={p.url} target="_blank" rel="noreferrer">
                <ExternalLink /> Open on Shopee
              </a>
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Other suggested cover titles; clicking one puts it in the field (still needs Save). */
function TitleOptions({ options, value, onPick }: { options: string[]; value: string; onPick: (t: string) => void }) {
  if (options.length < 2) return null
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => (
        <button
          key={o}
          className={cn('rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground', o === value.trim() && 'border-primary text-foreground')}
          onClick={() => onPick(o)}
        >
          {o}
        </button>
      ))}
    </div>
  )
}

/** Status of the Chrome extension that fills names and photos from Shopee pages. */
function ChromeHelper({ incomplete }: { incomplete: number }) {
  const qc = useQueryClient()
  const { data: s } = useQuery({
    queryKey: ['shopee-helper'],
    queryFn: () => api.get<ShopeeHelper>('/api/shopee/status'),
    refetchInterval: incomplete ? 5000 : 30000,
  })
  const last = s?.recent[0]?.at
  useEffect(() => {
    if (last) qc.invalidateQueries({ queryKey: ['products'] })
  }, [last, qc])
  const retry = useMutation({
    mutationFn: () => api.post<ShopeeHelper>('/api/shopee/retry'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['shopee-helper'] }),
  })
  if (!s || (!incomplete && !s.connected)) return null
  const check = s.connected && s.state === 'needs_check'
  return (
    <Card className={cn(check && 'border-amber-500/60')}>
      <CardContent className="grid gap-1.5 text-sm">
        <div className="flex items-center gap-2">
          {check ? <CircleAlert className="size-4 shrink-0 text-amber-400" />
            : s.connected ? (s.state === 'working' ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <CheckCircle2 className="size-4 shrink-0 text-ok" />)
              : <CircleDashed className="size-4 shrink-0 text-muted-foreground" />}
          <span className="font-medium">
            {check ? 'Shopee wants a login or a check in Chrome'
              : s.connected ? (s.state === 'paused' ? 'Chrome helper is paused' : s.left ? `Chrome helper is filling ${s.left} product(s)` : 'Chrome helper is connected')
                : `${incomplete} product(s) need a name and a photo`}
          </span>
        </div>
        {check && <p className="text-muted-foreground">Click the autoeditaff icon in Chrome, press <b>Show waiting tab</b>, finish the login or check there, then press <b>Resume</b>.</p>}
        {s.connected && !check && s.message && <p className="text-muted-foreground">{s.message}</p>}
        {!s.connected && (
          <div className="text-muted-foreground">
            <p>The Chrome helper reads them from the Shopee page in your own logged-in Chrome, one product about every 30 seconds. To install it once:</p>
            <ol className="ml-5 list-decimal">
              <li>Open <code className="text-foreground">chrome://extensions</code> and turn on <b>Developer mode</b>.</li>
              <li>Click <b>Load unpacked</b> and pick <code className="break-all text-foreground">{s.ext_dir}</code>.</li>
              <li>Keep Chrome open and logged in to Shopee.</li>
            </ol>
            <p>Or add a name and a photo by hand on each product below.</p>
          </div>
        )}
        {s.missing_shop > 0 && <p className="text-amber-300">{s.missing_shop} product(s) were added before the helper existed: paste their links again so it can find their pages.</p>}
        {s.gave_up > 0 && (
          <p className="text-muted-foreground">
            {s.gave_up} product(s) gave no data after 3 tries.{' '}
            <button className="underline" onClick={() => retry.mutate()}>Try again</button>
          </p>
        )}
      </CardContent>
    </Card>
  )
}

function useProduct(p: Product) {
  const qc = useQueryClient()
  const [edit, setEdit] = useState(false)
  const [name, setName] = useState(p.name || '')
  const [ver, setVer] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: ['products'] })
  const save = useMutation({
    mutationFn: () => api.patch(`/api/products/${p.id}`, { name }),
    onSuccess: () => {
      setEdit(false)
      refresh()
    },
  })
  const [coverTitle, setCoverTitle] = useState(p.cover_title ?? '')
  const saveCover = useMutation({
    mutationFn: () => api.patch(`/api/products/${p.id}`, { cover_title: coverTitle.trim() }),
    onSuccess: () => {
      toast.success('Cover title saved')
      refresh()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const [options, setOptions] = useState<string[]>([])
  const suggest = useMutation({
    mutationFn: () => api.post<{ title: string; source: 'llm' | 'rules'; options?: string[] }>(`/api/products/${p.id}/suggest-title`),
    onSuccess: (r) => {
      setCoverTitle(r.title)
      setOptions(r.options || [])
      toast.success(`Suggested “${r.title}”. Pick another below or Save to use it.`)
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const fitPx = coverFitPx(coverTitle.trim() || p.name || '')
  const fit = fitPx === null ? 'long' : fitPx >= COMFORT_PX ? 'big' : 'small'
  const rerender = useMutation({
    mutationFn: () => api.post<{ queued: number }>(`/api/products/${p.id}/rerender-covers`),
    onSuccess: (r) => toast.success(`${r.queued} videos queued`),
    onError: (e) => toast.error((e as Error).message),
  })
  const del = useMutation({ mutationFn: () => api.del(`/api/products/${p.id}`), onSuccess: refresh })

  const onPhoto = async (f?: File) => {
    if (!f) return
    try {
      await upload(`/api/products/${p.id}/photo`, [f], 'file')
      setVer(Date.now())
      refresh()
      toast.success('Photo replaced')
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  return { edit, setEdit, name, setName, ver, fileRef, save, coverTitle, setCoverTitle, saveCover, suggest, options, fit, rerender, del, onPhoto }
}

function ProductCard({ p }: { p: Product }) {
  const { edit, setEdit, name, setName, ver, fileRef, save, coverTitle, setCoverTitle, saveCover, suggest, options, fit, rerender, del, onPhoto } = useProduct(p)
  const [showPhoto, setShowPhoto] = useState(false)
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="relative">
        <button className="block w-full cursor-zoom-in" title={p.has_photo ? 'View photo' : 'Add a photo'} onClick={() => (p.has_photo ? setShowPhoto(true) : fileRef.current?.click())}>
          <Thumb src={p.has_photo ? `/api/products/${p.id}/photo?v=${ver}` : null} className="aspect-square w-full" />
        </button>
        <PhotoPreview p={p} ver={ver} open={showPhoto} onClose={() => setShowPhoto(false)} onReplace={() => fileRef.current?.click()} />
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
        <Button
          size="icon"
          variant="secondary"
          className="absolute bottom-2 right-2 size-8 opacity-90"
          onClick={() => fileRef.current?.click()}
          aria-label="Replace photo"
        >
          <Camera />
        </Button>
      </div>
      <div className="grid gap-2 p-3">
        {edit ? (
          <div className="flex gap-1">
            <Input value={name} onChange={(e) => setName(e.target.value)} className="h-8" autoFocus />
            <Button size="sm" onClick={() => save.mutate()}>Save</Button>
          </div>
        ) : (
          <button className="flex items-start gap-1 text-left text-sm font-medium" onClick={() => setEdit(true)}>
            <span className={cn('line-clamp-2 flex-1', !p.name && 'text-muted-foreground')}>{label(p)}</span>
            <Pencil className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
          </button>
        )}
        <div className="grid gap-1.5">
          <label className="flex justify-between text-[11px] text-muted-foreground">
            Cover title
            <span className={cn(fit === 'long' && 'text-amber-300')}>{fit === 'long' ? 'Too long for 2 lines' : fit === 'small' ? '2 lines, smaller text' : 'Fits in 2 lines'}</span>
          </label>
          <Textarea
            value={coverTitle}
            onChange={(e) => setCoverTitle(e.target.value.replace(/\n/g, ' '))}
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
            placeholder={p.name || 'Cover title'}
            maxLength={60}
            rows={2}
            className="min-h-0 resize-none py-1.5 text-sm"
            aria-label="Cover title"
          />
          {fit === 'long' && <p className="text-[11px] text-amber-300">It won't fit the cover frame in 2 lines. Shorten it, e.g. brand + product type.</p>}
          <TitleOptions options={options} value={coverTitle} onPick={setCoverTitle} />
          <div className="flex gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="flex-1"
              title="Suggest a short title"
              disabled={suggest.isPending}
              onClick={() => suggest.mutate()}
            >
              {suggest.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />} Suggest
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="flex-1"
              disabled={!coverTitle.trim() || coverTitle.trim() === (p.cover_title ?? '') || saveCover.isPending}
              onClick={() => saveCover.mutate()}
            >
              Save
            </Button>
          </div>
          <Button size="sm" variant="outline" disabled={rerender.isPending} onClick={() => rerender.mutate()}>
            Re-render covers
          </Button>
        </div>
        {p.incomplete && <p className="text-xs text-amber-300">{!p.name && !p.has_photo ? 'Needs a name and a photo' : !p.name ? 'Needs a name' : 'Needs a photo'}{p.note ? `. ${p.note}` : ''}</p>}
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          {p.url ? (
            <a href={p.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-foreground">
              Shopee <ExternalLink className="size-3" />
            </a>
          ) : (
            <span />
          )}
          <button
            className="hover:text-bad"
            onClick={() => confirm(`Remove ${label(p)} from the library?`) && del.mutate()}
            aria-label="Delete"
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      </div>
    </div>
  )
}

function ProductRow({ p }: { p: Product }) {
  const { edit, setEdit, name, setName, ver, fileRef, save, coverTitle, setCoverTitle, saveCover, suggest, options, fit, rerender, del, onPhoto } = useProduct(p)
  const [showPhoto, setShowPhoto] = useState(false)
  return (
    <li className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 lg:grid-cols-[48px_minmax(0,1fr)_minmax(0,1.3fr)_auto]">
      <PhotoPreview p={p} ver={ver} open={showPhoto} onClose={() => setShowPhoto(false)} onReplace={() => fileRef.current?.click()} />
      <button onClick={() => (p.has_photo ? setShowPhoto(true) : fileRef.current?.click())} title={p.has_photo ? 'View photo' : 'Add a photo'} className="relative cursor-zoom-in overflow-hidden rounded-md ring-primary hover:ring-2">
        <Thumb src={p.has_photo ? `/api/products/${p.id}/photo?v=${ver}` : null} className="aspect-square w-12" />
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
      </button>
      <div className="min-w-0">
        {edit ? (
          <div className="flex gap-1">
            <Input value={name} onChange={(e) => setName(e.target.value)} className="h-8" autoFocus />
            <Button size="sm" onClick={() => save.mutate()}>Save</Button>
          </div>
        ) : (
          <button className="flex max-w-full items-center gap-1 text-left text-sm font-medium" onClick={() => setEdit(true)} title="Rename">
            <span className={cn('truncate', !p.name && 'text-muted-foreground')}>{label(p)}</span>
            <Pencil className="size-3 shrink-0 text-muted-foreground" />
          </button>
        )}
        <p className="truncate text-xs text-muted-foreground lg:hidden">Cover: {p.cover_title || p.name || '–'}</p>
        {p.incomplete && <p className="truncate text-xs text-amber-300" title={p.note || ''}>{!p.name && !p.has_photo ? 'Needs a name and a photo' : !p.name ? 'Needs a name' : 'Needs a photo'}</p>}
      </div>
      <div className="col-span-3 row-start-2 flex items-center gap-1 lg:col-span-1 lg:row-start-1 lg:col-start-3">
        <Input value={coverTitle} onChange={(e) => setCoverTitle(e.target.value)} placeholder={p.name || 'Cover title'} maxLength={60} className="h-8" aria-label="Cover title" title="Cover title" />
        <span className={cn('w-14 shrink-0 text-right text-[11px] text-muted-foreground', fit === 'long' && 'text-amber-300')} title="Fits the cover frame in 2 lines?">{fit === 'long' ? 'Too long' : fit === 'small' ? 'Smaller' : 'Fits'}</span>
        <Button size="icon" variant="ghost" className="size-8 shrink-0" title="Suggest a short title" disabled={suggest.isPending} onClick={() => suggest.mutate()}>
          {suggest.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
        </Button>
        <Button size="sm" variant="secondary" className="h-8 shrink-0" disabled={!coverTitle.trim() || coverTitle.trim() === (p.cover_title ?? '') || saveCover.isPending} onClick={() => saveCover.mutate()}>
          Save
        </Button>
      </div>
      {options.length > 1 && (
        <div className="col-span-3 lg:col-span-2 lg:col-start-3">
          <TitleOptions options={options} value={coverTitle} onPick={setCoverTitle} />
        </div>
      )}
      <div className="col-start-3 row-start-1 flex items-center gap-0.5 lg:col-start-4">
        <Button size="icon" variant="ghost" className="size-8" title="Re-render covers of this product's videos" disabled={rerender.isPending} onClick={() => rerender.mutate()}>
          <RotateCcw />
        </Button>
        {p.url && (
          <a href={p.url} target="_blank" rel="noreferrer" title="Open on Shopee" className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
            <ExternalLink className="size-4" />
          </a>
        )}
        <button className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-bad" title="Delete" onClick={() => confirm(`Remove ${label(p)} from the library?`) && del.mutate()}>
          <Trash2 className="size-4" />
        </button>
      </div>
    </li>
  )
}
