import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, CheckCircle2, CircleDashed, ExternalLink, LayoutGrid, List, Loader2, Package, Pencil, Plus, RotateCcw, Sparkles, Trash2, XCircle } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Empty, Page, PageHeader, Thumb } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { api, upload, type Product } from '@/lib/api'
import { cn } from '@/lib/utils'

/** Every http(s) link in pasted text, in order, without duplicates. */
function parseLinks(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>"']+/g) || []
  return [...new Set(found.map((u) => u.replace(/[),.;]+$/, '')))]
}

interface AddRow { url: string; state: 'waiting' | 'adding' | 'added' | 'failed'; name?: string; error?: string }

export default function Products() {
  const qc = useQueryClient()
  const { data: products = [], isLoading } = useQuery({
    queryKey: ['products'],
    queryFn: () => api.get<Product[]>('/api/products'),
  })
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [rows, setRows] = useState<AddRow[]>([])
  const [view, setViewState] = useState<'grid' | 'list'>(() => (localStorage.getItem('products.view') === 'list' ? 'list' : 'grid'))
  const setView = (v: 'grid' | 'list') => {
    localStorage.setItem('products.view', v)
    setViewState(v)
  }
  const links = parseLinks(text)
  const busy = rows.some((x) => x.state === 'waiting' || x.state === 'adding')

  // One at a time: each link is fetched and named by the engine (and the LLM).
  const addAll = async (urls: string[], one?: string) => {
    setRows((prev) => [...prev.filter((x) => !urls.includes(x.url)), ...urls.map((url) => ({ url, state: 'waiting' as const }))])
    let ok = 0
    for (const url of urls) {
      setRows((prev) => prev.map((x) => (x.url === url ? { ...x, state: 'adding' } : x)))
      try {
        const res = await api.post<Product>('/api/products', { url, name: one || null })
        ok++
        setRows((prev) => prev.map((x) => (x.url === url ? { ...x, state: 'added', name: res.name } : x)))
        qc.invalidateQueries({ queryKey: ['products'] })
      } catch (e) {
        setRows((prev) => prev.map((x) => (x.url === url ? { ...x, state: 'failed', error: (e as Error).message } : x)))
      }
    }
    if (ok) toast.success(`Added ${ok} product${ok > 1 ? 's' : ''}`)
    if (ok < urls.length) toast.error(`${urls.length - ok} link${urls.length - ok > 1 ? 's' : ''} failed`)
  }
  const start = () => {
    const urls = links
    addAll(urls, urls.length === 1 ? name.trim() : undefined)
    setText('')
    setName('')
  }

  return (
    <>
      <PageHeader title="Products" sub="Your Shopee products: name + photo used to find the product in videos" />
      <Page className="grid gap-4">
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
              {links.length === 1 && (
                <Input placeholder="Short name (optional)" value={name} onChange={(e) => setName(e.target.value)} className="h-9 w-56" />
              )}
              <span className="text-xs text-muted-foreground">
                {links.length > 1 ? `${links.length} links found` : links.length === 1 ? '1 link' : text.trim() ? 'No link found in the text' : 'Name and photo are read from each link.'}
              </span>
              <Button className="ml-auto" disabled={!links.length || busy} onClick={start}>
                {busy ? <Loader2 className="animate-spin" /> : <Plus />} {links.length > 1 ? `Add ${links.length} products` : 'Add'}
              </Button>
            </div>
            {rows.length > 0 && (
              <ul className="grid gap-1 rounded-md border p-2 text-xs">
                {rows.map((x) => (
                  <li key={x.url} className="flex items-center gap-2">
                    {x.state === 'added' ? <CheckCircle2 className="size-3.5 shrink-0 text-ok" /> : x.state === 'failed' ? <XCircle className="size-3.5 shrink-0 text-bad" /> : x.state === 'adding' ? <Loader2 className="size-3.5 shrink-0 animate-spin text-run" /> : <CircleDashed className="size-3.5 shrink-0 text-muted-foreground" />}
                    <span className={cn('min-w-0 flex-1 truncate', x.state === 'added' ? 'text-foreground' : 'text-muted-foreground')} title={x.error || x.url}>
                      {x.state === 'added' ? x.name : x.state === 'failed' ? `${x.url} · ${x.error}` : x.url}
                    </span>
                    {x.state === 'failed' && !busy && (
                      <button className="flex items-center gap-1 text-primary hover:underline" onClick={() => addAll([x.url])}>
                        <RotateCcw className="size-3" /> Retry
                      </button>
                    )}
                  </li>
                ))}
                {!busy && (
                  <li>
                    <button className="text-muted-foreground hover:text-foreground" onClick={() => setRows([])}>
                      Clear
                    </button>
                  </li>
                )}
              </ul>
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

function useProduct(p: Product) {
  const qc = useQueryClient()
  const [edit, setEdit] = useState(false)
  const [name, setName] = useState(p.name)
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
  const suggest = useMutation({
    mutationFn: () => api.post<{ title: string; source: 'llm' | 'rules' }>(`/api/products/${p.id}/suggest-title`),
    onSuccess: (r) => {
      setCoverTitle(r.title)
      toast.success(`Suggested “${r.title}”. Save to use it.`)
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const len = coverTitle.trim().length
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
  return { edit, setEdit, name, setName, ver, fileRef, save, coverTitle, setCoverTitle, saveCover, suggest, len, rerender, del, onPhoto }
}

function ProductCard({ p }: { p: Product }) {
  const { edit, setEdit, name, setName, ver, fileRef, save, coverTitle, setCoverTitle, saveCover, suggest, len, rerender, del, onPhoto } = useProduct(p)
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="relative">
        <Thumb src={p.has_photo ? `/api/products/${p.id}/photo?v=${ver}` : null} className="aspect-square w-full" />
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
            <span className="line-clamp-2 flex-1">{p.name}</span>
            <Pencil className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
          </button>
        )}
        <div className="grid gap-1.5">
          <label className="flex justify-between text-[11px] text-muted-foreground">
            Cover title
            <span className={cn('tabular-nums', len > 22 && 'text-amber-300')}>{len}/22</span>
          </label>
          <Input
            value={coverTitle}
            onChange={(e) => setCoverTitle(e.target.value)}
            placeholder={p.name}
            maxLength={60}
            className="h-8"
            aria-label="Cover title"
          />
          {len > 22 && <p className="text-[11px] text-amber-300">Long titles shrink on the cover. Try brand + product name.</p>}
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
        {p.note && <p className="text-xs text-amber-300">{p.note}</p>}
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
            onClick={() => confirm(`Remove ${p.name} from the library?`) && del.mutate()}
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
  const { edit, setEdit, name, setName, ver, fileRef, save, coverTitle, setCoverTitle, saveCover, suggest, len, rerender, del, onPhoto } = useProduct(p)
  return (
    <li className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 lg:grid-cols-[48px_minmax(0,1fr)_minmax(0,320px)_auto]">
      <button onClick={() => fileRef.current?.click()} title="Replace photo" className="relative overflow-hidden rounded-md ring-primary hover:ring-2">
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
            <span className="truncate">{p.name}</span>
            <Pencil className="size-3 shrink-0 text-muted-foreground" />
          </button>
        )}
        <p className="truncate text-xs text-muted-foreground lg:hidden">Cover: {p.cover_title || p.name}</p>
        {p.note && <p className="truncate text-xs text-amber-300">{p.note}</p>}
      </div>
      <div className="col-span-3 row-start-2 flex items-center gap-1 lg:col-span-1 lg:row-start-1 lg:col-start-3">
        <Input value={coverTitle} onChange={(e) => setCoverTitle(e.target.value)} placeholder={p.name} maxLength={60} className="h-8" aria-label="Cover title" title="Cover title" />
        <span className={cn('w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground', len > 22 && 'text-amber-300')}>{len}/22</span>
        <Button size="icon" variant="ghost" className="size-8 shrink-0" title="Suggest a short title" disabled={suggest.isPending} onClick={() => suggest.mutate()}>
          {suggest.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
        </Button>
        <Button size="sm" variant="secondary" className="h-8 shrink-0" disabled={!coverTitle.trim() || coverTitle.trim() === (p.cover_title ?? '') || saveCover.isPending} onClick={() => saveCover.mutate()}>
          Save
        </Button>
      </div>
      <div className="col-start-3 row-start-1 flex items-center gap-0.5 lg:col-start-4">
        <Button size="icon" variant="ghost" className="size-8" title="Re-render covers of this product's videos" disabled={rerender.isPending} onClick={() => rerender.mutate()}>
          <RotateCcw />
        </Button>
        {p.url && (
          <a href={p.url} target="_blank" rel="noreferrer" title="Open on Shopee" className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
            <ExternalLink className="size-4" />
          </a>
        )}
        <button className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-bad" title="Delete" onClick={() => confirm(`Remove ${p.name} from the library?`) && del.mutate()}>
          <Trash2 className="size-4" />
        </button>
      </div>
    </li>
  )
}
