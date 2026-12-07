import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Camera, ChevronRight, CircleAlert, Clapperboard, ExternalLink, Loader2, PackageSearch, Pencil, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Empty, jobThumbUrl, Page, PageHeader, StatusBadge, Thumb } from '@/components/common'
import { ProductVideosDialog } from '@/components/products/ProductVideosDialog'
import { ProductLinks } from '@/components/products/ProductLinks'
import { CoverTitleEditor, FileNameField, PhotoPreview, photoUrl, productLabel, TitleReview, usePhotoUpload } from '@/components/products/ProductParts'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { VideoPanel } from '@/components/VideoPanel'
import { api, jobTitle, type Product } from '@/lib/api'
import { fmtDate, fmtNumber, useT } from '@/lib/i18n'
import { useCanEditProducts } from '@/lib/me'
import { count, overall, pct, rangeText, rp, summarize } from '@/lib/productTable'
import { cn } from '@/lib/utils'
import { useJobs } from '@/pages/Jobs'

const JOBS_SHOWN = 8

/** One product: photo, numbers from its Shopee links, cover title and download name, every
 *  seller link with its offer, and the edits made with it. */
export default function ProductDetail() {
  const { id = '' } = useParams()
  const t = useT()
  const { data: products, isLoading } = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/api/products') })
  const p = products?.find((x) => x.id === id)
  if (!p) {
    return (
      <>
        <PageHeader title={isLoading ? t.common.loading : t.products.detail.notFound} />
        <Page className="grid gap-4">
          <BackLink />
          {!isLoading && (
            <Empty icon={<PackageSearch className="size-8" />} title={t.products.detail.notFound}>
              <p className="text-sm text-muted-foreground">{t.products.detail.notFoundBody}</p>
            </Empty>
          )}
        </Page>
      </>
    )
  }
  return <Detail p={p} />
}

function BackLink() {
  const t = useT()
  return (
    <Link to="/products" className="flex w-fit items-center gap-1.5 rounded-full py-1 pr-3 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-4" /> {t.products.detail.back}
    </Link>
  )
}

function Detail({ p }: { p: Product }) {
  const t = useT()
  const d = t.products.detail
  const canEdit = useCanEditProducts()
  const s = summarize(p)
  const o = overall(p)
  const name = productLabel(p, t)
  const photo = usePhotoUpload(p)
  const [showPhoto, setShowPhoto] = useState(false)
  const [videosOpen, setVideosOpen] = useState(false)
  useEffect(() => {
    window.scrollTo(0, 0) // opened from a scrolled list: start at the top
  }, [p.id])
  const sub = [p.id, p.created ? d.added(fmtDate(p.created)) : ''].filter(Boolean).join(' · ')
  const hasNumbers = [o.price, o.commission, o.commissionPct, o.soldMonth, o.soldTotal, o.creators, o.rating].some((v) => v != null) || o.noOffer
  return (
    <>
      <PageHeader className="max-w-6xl" title={name} sub={sub} />
      <Page className="grid max-w-6xl gap-4">
        <BackLink />
        <Card className="py-4 md:py-5">
          <CardContent className="grid gap-5 px-4 md:grid-cols-[minmax(0,260px)_minmax(0,1fr)] md:px-5">
            <div className="relative mx-auto w-full max-w-[320px] self-start md:max-w-none">
              <button
                className="block w-full overflow-hidden rounded-xl cursor-zoom-in"
                title={p.has_photo ? t.products.viewPhoto : canEdit ? t.products.addPhoto : t.products.noPhoto}
                onClick={() => (p.has_photo ? setShowPhoto(true) : canEdit && photo.pick())}
              >
                <Thumb src={photoUrl(p, photo.ver)} className="aspect-square w-full" />
              </button>
              {canEdit && (
                <Button size="icon" variant="secondary" className="absolute right-2 bottom-2 size-9 opacity-95" onClick={photo.pick} aria-label={t.products.replacePhoto} title={t.products.replacePhoto}>
                  <Camera />
                </Button>
              )}
              {canEdit && photo.input}
              <PhotoPreview p={p} ver={photo.ver} open={showPhoto} onClose={() => setShowPhoto(false)} onReplace={photo.pick} canEdit={canEdit} />
            </div>
            <div className="grid min-w-0 content-start gap-4">
              <div className="grid gap-1.5">
                <NameField p={p} canEdit={canEdit} />
                {s.shops.length > 0 && (
                  <p className="flex flex-wrap gap-1.5 text-xs">
                    <span className="sr-only">{d.shops}:</span>
                    {s.shops.map((shop) => (
                      <span key={shop} className="rounded-full bg-secondary px-2.5 py-0.5 text-secondary-foreground">{shop}</span>
                    ))}
                  </p>
                )}
                {p.title && p.title !== p.name && (
                  <p className="line-clamp-2 text-xs text-muted-foreground" title={p.title}>
                    {d.shopeeTitle}: {p.title}
                  </p>
                )}
                {p.incomplete && (
                  <p className="flex items-center gap-1.5 text-xs text-warn">
                    <CircleAlert className="size-3.5 shrink-0" />
                    {!p.name && !p.has_photo ? t.products.needsBoth : !p.name ? t.products.needsName : t.products.needsPhoto}
                    {p.note ? `. ${p.note}` : ''}
                  </p>
                )}
              </div>
              {hasNumbers ? (
                <div className="grid gap-1.5">
                  <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <Kpi label={t.products.col.price} value={o.price ? rangeText(o.price, rp) : null} />
                    <Kpi
                      label={t.products.col.commission}
                      value={o.commission ? rangeText(o.commission, rp) : o.commissionPct ? rangeText(o.commissionPct, pct) : o.noOffer ? t.products.noOfferShort : null}
                      extra={o.commission && o.commissionPct ? rangeText(o.commissionPct, pct) : undefined}
                      tone={o.commission || o.commissionPct ? 'ok' : undefined}
                    />
                    <Kpi label={t.products.col.sold_month} value={o.soldMonth != null ? count(o.soldMonth) : null} />
                    <Kpi label={d.soldTotal} value={o.soldTotal != null ? count(o.soldTotal) : null} />
                    <Kpi
                      label={t.products.col.creators}
                      value={o.creators != null ? `${o.creatorLinks > 1 ? '≈ ' : ''}${count(o.creators)}` : null}
                      tip={o.creatorLinks > 1 ? d.creatorsSumTip : undefined}
                    />
                    <Kpi label={d.rating} value={o.rating != null ? `★ ${fmtNumber(o.rating, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}` : null} />
                  </dl>
                  <p className="text-xs text-muted-foreground">{d.overallOf(o.shopee)}</p>
                </div>
              ) : (
                <p className="rounded-lg bg-surface-high px-3 py-2.5 text-xs text-muted-foreground">{d.noNumbers}</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {p.url && (
                  <Button asChild variant="outline" size="sm">
                    <a href={p.url} target="_blank" rel="noreferrer">
                      <ExternalLink /> {t.products.openOnShopee}
                    </a>
                  </Button>
                )}
                {(p.n_done ?? 0) > 0 && (
                  <Button variant="secondary" size="sm" onClick={() => setVideosOpen(true)}>
                    <Clapperboard /> {t.products.videoCount(p.n_done!)}
                  </Button>
                )}
                {s.posts > 0 && <span className="text-xs text-muted-foreground">{d.reported(s.posts)}</span>}
                {canEdit && <DeleteButton p={p} />}
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Section title={d.coverSection}>
            {canEdit ? (
              <div className="grid gap-4">
                <CoverTitleEditor p={p} />
                <TitleReview products={[p]} scoped />
                <FileNameField key={p.file_name ?? ''} p={p} />
              </div>
            ) : (
              <div className="grid gap-1 text-sm">
                <p>{t.products.cover(p.cover_title || p.name || '–')}</p>
                {p.file_stem && <p className="text-xs text-muted-foreground">{t.products.downloadsAs(p.file_stem)}</p>}
              </div>
            )}
          </Section>
          <Section title={d.videosSection}>
            <Videos productId={p.id} />
          </Section>
        </div>

        <ProductVideosDialog key={videosOpen ? 'open' : 'closed'} productId={p.id} initial="done" open={videosOpen} onOpenChange={setVideosOpen} />

        <Section title={d.linksSection}>
          <ProductLinks product={p} />
        </Section>
      </Page>
    </>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="gap-3 py-4 md:py-5">
      <h2 className="px-4 text-base font-medium md:px-5">{title}</h2>
      <CardContent className="px-4 md:px-5">{children}</CardContent>
    </Card>
  )
}

function Kpi({ label, value, extra, tone, tip }: { label: string; value: string | null; extra?: string; tone?: 'ok'; tip?: string }) {
  return (
    <div className="grid content-start gap-0.5 rounded-lg bg-surface-high px-3 py-2.5" title={tip}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="grid min-w-0">
        <span className={cn('text-base leading-6 font-medium text-pretty tabular-nums @4xl/main:text-lg', value == null && 'text-muted-foreground/60', tone === 'ok' && 'text-ok')}>{value ?? '–'}</span>
        {extra && <span className="text-xs text-muted-foreground">{extra}</span>}
      </dd>
    </div>
  )
}

function NameField({ p, canEdit }: { p: Product; canEdit: boolean }) {
  const t = useT()
  const qc = useQueryClient()
  const [edit, setEdit] = useState(false)
  const [name, setName] = useState(p.name || '')
  const save = useMutation({
    mutationFn: () => api.patch(`/api/products/${p.id}`, { name: name.trim() }),
    onSuccess: () => {
      setEdit(false)
      qc.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (e) => toast.error((e as Error).message),
  })
  if (edit) {
    return (
      <div className="flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && save.mutate()} className="h-10" autoFocus aria-label={t.products.col.name} />
        <Button disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>{t.common.save}</Button>
        <Button variant="ghost" onClick={() => (setEdit(false), setName(p.name || ''))}>{t.common.cancel}</Button>
      </div>
    )
  }
  const label = <span className={cn('text-xl leading-7 font-medium', !p.name && 'text-muted-foreground')}>{productLabel(p, t)}</span>
  return canEdit ? (
    <button className="group flex w-fit items-start gap-2 text-left" onClick={() => setEdit(true)} title={t.products.rename}>
      {label}
      <Pencil className="mt-1.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
    </button>
  ) : (
    label
  )
}

function DeleteButton({ p }: { p: Product }) {
  const t = useT()
  const qc = useQueryClient()
  const nav = useNavigate()
  const del = useMutation({
    mutationFn: () => api.del(`/api/products/${p.id}`),
    onSuccess: () => {
      toast.success(t.products.detail.removed)
      qc.invalidateQueries({ queryKey: ['products'] })
      nav('/products')
    },
    onError: (e) => toast.error((e as Error).message),
  })
  return (
    <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground hover:text-bad" disabled={del.isPending} onClick={() => confirm(t.products.removeAsk(productLabel(p, t))) && del.mutate()}>
      {del.isPending ? <Loader2 className="animate-spin" /> : <Trash2 />} {t.products.detail.deleteProduct}
    </Button>
  )
}

/** The newest edits made with this product, each opening in a pop-up. */
function Videos({ productId }: { productId: string }) {
  const t = useT()
  const [openId, setOpenId] = useState<string | null>(null)
  const [allOpen, setAllOpen] = useState(false)
  const { data: jobs = [], isLoading } = useJobs(productId)
  const openJob = jobs.find((j) => j.id === openId)
  if (isLoading) return <p className="text-sm text-muted-foreground">{t.common.loading}</p>
  if (!jobs.length) return <p className="text-sm text-muted-foreground">{t.products.detail.noJobs}</p>
  return (
    <div className="grid gap-2">
      <ul className="-mx-2 grid">
        {jobs.slice(0, JOBS_SHOWN).map((j) => (
          <li key={j.id}>
            <button type="button" onClick={() => setOpenId(j.id)} className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-foreground/[0.04]">
              <Thumb src={jobThumbUrl(j)} className="aspect-[9/16] w-9 shrink-0 rounded-md" />
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-sm font-medium">{jobTitle(j)}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {[j.video_id, j.account_name, fmtDate(j.created)].filter(Boolean).join(' · ')}
                </span>
              </span>
              <StatusBadge job={j} />
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
      {jobs.length > JOBS_SHOWN && (
        <button type="button" onClick={() => setAllOpen(true)} className="flex h-11 w-fit items-center text-sm text-primary hover:underline md:h-10">
          {t.products.detail.seeAll(jobs.length)} →
        </button>
      )}
      <Dialog open={!!openJob} onOpenChange={(o) => !o && setOpenId(null)}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">{openJob && <VideoPanel job={openJob} />}</DialogContent>
      </Dialog>
      <ProductVideosDialog key={allOpen ? 'open' : 'closed'} productId={productId} initial="all" open={allOpen} onOpenChange={setAllOpen} />
    </div>
  )
}
