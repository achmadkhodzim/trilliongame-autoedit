import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CircleAlert, CircleDashed, FileSearch, Loader2, Package, Percent, Plus, RefreshCw, RotateCcw, Search, Sparkles, Telescope, X, XCircle } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Empty, Page, PageHeader } from '@/components/common'
import { Segmented } from '@/components/Segmented'
import { SellersView } from '@/components/products/SellersView'
import { TitleReview } from '@/components/products/ProductParts'
import { ProductTable } from '@/components/products/ProductTable'
import { Button } from '@/components/ui/button'
import { useMe } from '@/lib/me'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Progress } from '@/components/ui/progress'
import { useProducts } from '@/lib/activeAccount'
import { api, type OfferProgress, type Product, type ProductImport, type ShopeeHelper, type TitleSuggestion } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { offerCount, offersOpen } from '@/lib/linkStats'
import { useCanEditProducts } from '@/lib/me'
import { matchProduct, nextSort, parseSort, sortProducts, summarize, type ProductSort, type SortState } from '@/lib/productTable'
import { cn } from '@/lib/utils'

/** Every http(s) link in pasted text, in order, without duplicates. */
function parseLinks(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>"']+/g) || []
  return [...new Set(found.map((u) => u.replace(/[),.;]+$/, '')))]
}

/** A dictionary string with **bold** and `code` parts, as JSX. */
function rich(s: string) {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) =>
    part.startsWith('**') ? <b key={i}>{part.slice(2, -2)}</b>
      : part.startsWith('`') ? <code key={i} className="break-all text-foreground">{part.slice(1, -1)}</code>
        : part,
  )
}

const SORT_KEY = 'products.sort'
const VIEW_KEY = 'products.view'
type PageView = 'products' | 'sellers'

function savedView(): PageView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'sellers' ? 'sellers' : 'products'
  } catch {
    return 'products'
  }
}

export default function Products() {
  const qc = useQueryClient()
  const t = useT()
  const canEdit = useCanEditProducts() // uploaders only look at products and links
  const owner = useMe().data?.role === 'owner'
  const { data: products = [], isLoading } = useProducts()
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
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const queueTitles = useMutation({
    mutationFn: (ids: string[]) => api.post<TitleSuggestion[]>('/api/title-suggestions', { ids }),
    onSuccess: (r) => {
      qc.setQueryData(['title-suggestions'], r)
      setSelected(new Set())
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const [view, setViewState] = useState<PageView>(savedView)
  const setView = (v: PageView) => {
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* storage unavailable: the choice lasts until reload */
    }
    setViewState(v)
  }
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSortState] = useState<SortState>(() => parseSort(localStorage.getItem(SORT_KEY)))
  const onSort = (key: ProductSort) => {
    const n = nextSort(sort, key)
    localStorage.setItem(SORT_KEY, `${n.key}:${n.dir}`)
    setSortState(n)
  }
  const table = useMemo(
    () => sortProducts(products.filter((p) => matchProduct(p, q)).map((p) => ({ p, s: summarize(p) })), sort),
    [products, q, sort],
  )
  const shownIds = table.map((r) => r.p.id)
  const allShown = shownIds.length > 0 && shownIds.every((id) => selected.has(id))
  const someShown = shownIds.some((id) => selected.has(id))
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
      <PageHeader className="max-w-7xl" title={t.products.title} sub={t.products.sub}>
        {owner && (
          <Button variant="outline" className="max-md:size-11 max-md:px-0" asChild>
            <Link to="/research" title={t.research.openResearch} aria-label={t.research.openResearch}>
              <Telescope /> <span className="max-md:hidden">{t.research.openResearch}</span>
            </Link>
          </Button>
        )}
      </PageHeader>
      <Page className="grid max-w-7xl gap-4">
        {canEdit && <ChromeHelper incomplete={products.filter((p) => p.incomplete).length} />}
        {canEdit && (
        <Card>
          <CardContent className="grid gap-2">
            <Textarea
              placeholder={t.products.pastePlaceholder}
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={2}
              className="max-h-48"
            />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">
                {links.length > 1 ? t.products.linksFound(links.length) : links.length === 1 ? t.products.oneLink : text.trim() ? t.products.noLinkInText : t.products.pasteHint}
              </span>
              <Button
                className="ml-auto"
                disabled={!links.length || queue.isPending}
                onClick={() => {
                  queue.mutate(links)
                  setText('')
                }}
              >
                {queue.isPending ? <Loader2 className="animate-spin" /> : <Plus />} {links.length > 1 ? t.products.addN(links.length) : t.common.add}
              </Button>
            </div>
            {rows.length > 0 && (
              <div className="grid gap-1.5 rounded-md border p-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{busy ? t.products.adding(Math.min(done + 1, rows.length), rows.length) : t.products.addedOf(nAdded, rows.length)}</span>
                  {!busy && (
                    <button className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => clear.mutate()}>
                      {t.products.clear}
                    </button>
                  )}
                </div>
                {busy && <Progress value={(done / rows.length) * 100} className="h-1" />}
                <ul className="grid max-h-60 gap-1 overflow-y-auto">
                  {rows.map((x) => (
                    <li key={x.url} className="flex items-center gap-2">
                      {x.state === 'added' ? (
                        x.incomplete ? <CircleAlert className="size-3.5 shrink-0 text-warn" /> : <CheckCircle2 className="size-3.5 shrink-0 text-ok" />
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
                            ? t.products.importIncomplete(x.name || t.products.productN(x.id ?? ''))
                            : x.name
                          : x.state === 'failed'
                            ? `${x.url} · ${x.error}`
                            : x.url}
                      </span>
                      {x.state === 'failed' && (
                        <button className="flex items-center gap-1 text-primary hover:underline" onClick={() => queue.mutate([x.url])}>
                          <RotateCcw className="size-3" /> {t.common.retry}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
        )}

        {canEdit && <TitleReview products={products} />}
        {!isLoading && products.length === 0 && (
          <Empty icon={<Package className="size-8" />} title={t.products.noProducts}>
            <p className="text-sm text-muted-foreground">{canEdit ? t.products.emptyEdit : t.products.emptyView}</p>
          </Empty>
        )}
        {products.length > 0 && (
          <Segmented
            value={view}
            onChange={setView}
            label={t.products.sellers.viewLabel}
            className="max-w-xs"
            options={[
              { value: 'products', label: t.products.sellers.viewProducts },
              { value: 'sellers', label: t.products.sellers.viewSellers },
            ]}
          />
        )}
        {products.length > 0 && view === 'sellers' && <SellersView products={products} />}
        {products.length > 0 && view === 'products' && (
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.products.filterPlaceholder} aria-label={t.products.filter} className="h-10 rounded-full pr-9 pl-9" />
                {q && (
                  <button className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/8 hover:text-foreground" onClick={() => setQ('')} aria-label={t.products.clear}>
                    <X className="size-4" />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground sm:ml-auto">
                <label className={cn('flex h-9 items-center gap-2 pr-1', canEdit && 'cursor-pointer')}>
                  {canEdit && <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={allShown}
                    ref={(el) => {
                      if (el) el.indeterminate = someShown && !allShown
                    }}
                    onChange={() =>
                      setSelected((s) => {
                        const n = new Set(s)
                        for (const id of shownIds) {
                          if (allShown) n.delete(id)
                          else n.add(id)
                        }
                        return n
                      })
                    }
                    aria-label={t.products.selectAll}
                  />}
                  {selected.size ? t.products.selectedOf(selected.size, products.length) : q ? t.products.shownOf(table.length, products.length) : t.products.count(products.length)}
                </label>
                {canEdit && <UpdateData products={products} picked={selected} />}
                {canEdit && selected.size > 0 && (
                  <>
                    <Button size="sm" variant="secondary" disabled={queueTitles.isPending} onClick={() => queueTitles.mutate([...selected])}>
                      <Sparkles /> {t.products.regenTitles(selected.size)}
                    </Button>
                    <button className="hover:text-foreground" onClick={() => setSelected(new Set())}>
                      {t.products.clearSelection}
                    </button>
                  </>
                )}
              </div>
            </div>
            {table.length ? (
              <ProductTable rows={table} sort={sort} onSort={onSort} selected={selected} onToggle={toggle} canEdit={canEdit} />
            ) : (
              <p className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{t.products.noMatch}</p>
            )}
          </div>
        )}
      </Page>
    </>
  )
}

/** "Update data": the Chrome helper reads the product pages (sales, price, rating) and the
 *  affiliate offer pages (commission, creators) of the picked products' Shopee links, or of
 *  every link still missing them when none are picked. */
function UpdateData({ products, picked }: { products: Product[]; picked: Set<string> }) {
  const t = useT()
  const qc = useQueryClient()
  const x = t.products.offers
  const { data: s } = useQuery({ queryKey: ['shopee-helper'], queryFn: () => api.get<ShopeeHelper>('/api/shopee/status') })
  const n = offerCount(products, picked)
  const ask = useMutation({
    mutationFn: () => api.post<OfferProgress & { added: number; pages: number; no_ids: number }>('/api/shopee/offers', picked.size ? { product_ids: [...picked] } : {}),
    onSuccess: (r) => {
      toast.success(x.asked(r.added, r.pages, r.no_ids))
      qc.invalidateQueries({ queryKey: ['shopee-helper'] })
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const off = !s?.connected
  const tip = off ? x.needsHelper : !n ? x.none : picked.size ? x.tipPicked : x.tipAll
  return (
    <span title={tip}>
      <Button size="sm" variant="secondary" disabled={off || !n || ask.isPending} onClick={() => ask.mutate()}>
        {offersOpen(s?.offers) || s?.pages?.left ? <Loader2 className="animate-spin" /> : <RefreshCw />} {picked.size ? x.readPicked(n) : x.read(n)}
      </Button>
    </span>
  )
}

/** Status of the Chrome extension that fills names and photos from Shopee pages. */
function ChromeHelper({ incomplete }: { incomplete: number }) {
  const t = useT()
  const qc = useQueryClient()
  const { data: s } = useQuery({
    queryKey: ['shopee-helper'],
    queryFn: () => api.get<ShopeeHelper>('/api/shopee/status'),
    refetchInterval: (q) => (incomplete || offersOpen(q.state.data?.offers) || q.state.data?.pages?.left ? 5000 : 30000),
  })
  const last = s?.recent[0]?.at
  const o = s?.offers
  const read = o ? o.done + o.no_offer : 0 // offer numbers that changed a product
  useEffect(() => {
    if (last || read) qc.invalidateQueries({ queryKey: ['products'] })
  }, [last, read, qc])
  const retry = useMutation({
    mutationFn: () => api.post<ShopeeHelper>('/api/shopee/retry'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['shopee-helper'] }),
  })
  if (!s || (!incomplete && !s.connected)) return null
  const check = s.connected && s.state === 'needs_check'
  const h = t.products.helper
  return (
    <Card className={cn(check && 'border-warn/60')}>
      <CardContent className="grid gap-1.5 text-sm">
        <div className="flex items-center gap-2">
          {check ? <CircleAlert className="size-4 shrink-0 text-warn" />
            : s.connected ? (s.state === 'working' ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <CheckCircle2 className="size-4 shrink-0 text-ok" />)
              : <CircleDashed className="size-4 shrink-0 text-muted-foreground" />}
          <span className="font-medium">
            {check ? h.check
              : s.connected ? (s.state === 'paused' ? h.paused : s.left ? h.filling(s.left) : h.connected)
                : h.needData(incomplete)}
          </span>
        </div>
        {check && <p className="text-muted-foreground">{rich(h.checkHow)}</p>}
        {s.connected && s.pages && s.pages.total > 0 && <PagesLine p={s.pages} />}
        {s.connected && o && o.total > 0 && <OfferLine o={o} />}
        {s.connected && !check && s.message && <p className="text-muted-foreground">{s.message}</p>}
        {!s.connected && (
          <div className="text-muted-foreground">
            <p>{h.installIntro}</p>
            <ol className="ml-5 list-decimal">
              <li>{rich(h.step1)}</li>
              <li>{rich(h.step2(s.ext_dir))}</li>
              <li>{h.step3}</li>
            </ol>
            <p>{h.byHand}</p>
          </div>
        )}
        {s.missing_shop > 0 && <p className="text-warn">{h.missingShop(s.missing_shop)}</p>}
        {s.gave_up > 0 && (
          <p className="text-muted-foreground">
            {h.gaveUp(s.gave_up)}{' '}
            <button className="underline" onClick={() => retry.mutate()}>{t.common.tryAgain}</button>
          </p>
        )}
      </CardContent>
    </Card>
  )
}

/** The "Update data" run's product pages: reading n/total, or how many were read. */
function PagesLine({ p }: { p: { total: number; left: number } }) {
  const x = useT().products.offers
  return (
    <p className="flex items-center gap-2 text-muted-foreground">
      <FileSearch className="size-4 shrink-0" />
      {p.left ? x.pagesReading(p.total - p.left, p.total) : x.pagesDone(p.total)}
    </p>
  )
}

/** The "Update data" run's offer pages: waiting, reading n/total, or what it found. */
function OfferLine({ o }: { o: OfferProgress }) {
  const x = useT().products.offers
  const open = offersOpen(o)
  return (
    <p className="flex items-center gap-2 text-muted-foreground">
      <Percent className="size-4 shrink-0" />
      {!open ? x.finished(o.done, o.no_offer, o.failed, o.stopped)
        : o.waiting === o.total ? x.waiting
          : x.reading(o.total - open, o.total)}
    </p>
  )
}
