import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, ExternalLink, Loader2, Package, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Empty, Page, PageHeader, Thumb } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { api, upload, type Product } from '@/lib/api'
import { cn } from '@/lib/utils'

export default function Products() {
  const qc = useQueryClient()
  const { data: products = [], isLoading } = useQuery({
    queryKey: ['products'],
    queryFn: () => api.get<Product[]>('/api/products'),
  })
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const add = useMutation({
    mutationFn: () => api.post<Product>('/api/products', { url, name: name || null }),
    onSuccess: (p) => {
      toast.success(`Added ${p.name}`)
      setUrl('')
      setName('')
      qc.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (e) => toast.error((e as Error).message),
  })

  return (
    <>
      <PageHeader title="Products" sub="Your Shopee products: name + photo used to find the product in videos" />
      <Page className="grid gap-4">
        <Card>
          <CardContent className="grid gap-2 sm:grid-cols-[1fr_220px_auto]">
            <Input placeholder="Shopee product link" value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" />
            <Input placeholder="Short name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
            <Button disabled={!url.trim() || add.isPending} onClick={() => add.mutate()}>
              {add.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Add
            </Button>
          </CardContent>
        </Card>

        {!isLoading && products.length === 0 && (
          <Empty icon={<Package className="size-8" />} title="No products yet">
            <p className="text-sm text-muted-foreground">Paste a Shopee link above. Name and photo are read from the link.</p>
          </Empty>
        )}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {products.map((p) => (
            <ProductCard key={p.id} p={p} />
          ))}
        </div>
      </Page>
    </>
  )
}

function ProductCard({ p }: { p: Product }) {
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
