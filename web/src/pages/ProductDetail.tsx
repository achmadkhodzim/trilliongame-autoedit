import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Camera, CircleAlert, Copy, ExternalLink, Link2, Loader2, PackageSearch, Pencil, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Empty, jobThumbUrl, Page, PageHeader, Thumb } from '@/components/common'
import { useLinksByJob, type LinkFilter } from '@/components/products/LinkVideos'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { copyText } from '@/lib/clipboard'
import { linkName } from '@/lib/links'
import { statLine } from '@/lib/linkStats'
import { LinkPhoto } from '@/components/products/LinkPhoto'
import { ProductLinks } from '@/components/products/ProductLinks'
import { CoverTitleEditor, FileNameField, PhotoPreview, photoUrl, productLabel, TitleReview, usePhotoUpload } from '@/components/products/ProductParts'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ScrollRow } from '@/components/ScrollRow'
import { useActiveAccount, useProducts } from '@/lib/activeAccount'
import { api, jobTitle, type Job, type Product, type ProductLink } from '@/lib/api'
import { fmtDate, fmtNumber, useT } from '@/lib/i18n'
import { useCanEditProducts } from '@/lib/me'
import { count, rangeText, rp, summarize } from '@/lib/productTable'
import { cn } from '@/lib/utils'
import { inStage, postStats, STAGE_TABS, stageCounts, type StageTab } from '@/lib/videoStage'
import { useJobs } from '@/pages/Jobs'
import { PctBadge } from '@/components/PctBadge'

const VIDEOS_SHOWN = 24

/** One product: photo, numbers from its Shopee links, cover title and download name, every
 *  seller link with its offer, and the edits made with it. */
export default function ProductDetail() {
  const { id = '' } = useParams()
  const t = useT()
  const { data: products, isLoading } = useProducts()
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
  const o = summarize(p)
  const name = productLabel(p, t)
  const photo = usePhotoUpload(p)
  const [showPhoto, setShowPhoto] = useState(false)
  const jobsQ = useJobs(p.id)
  const loaded = jobsQ.data !== undefined
  const stats = postStats(jobsQ.data ?? [])
  const [active] = useActiveAccount()
  const [filterState, setFilterState] = useState<{ pid: string; account: string; f: LinkFilter } | null>(null)
  // another product or account: the filter (a snapshot of job ids) is over
  const linkFilter = filterState?.pid === p.id && filterState.account === active ? filterState.f : null
  const setLinkFilter = (f: LinkFilter | null) => setFilterState(f && { pid: p.id, account: active, f })
  const seeAllOfLink = (f: LinkFilter) => {
    setLinkFilter(f)
    requestAnimationFrame(() => document.getElementById('videos')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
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
                {o.shops.length > 0 && (
                  <p className="flex flex-wrap gap-1.5 text-xs">
                    <span className="sr-only">{d.shops}:</span>
                    {o.shops.map((shop) => (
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
                  <dl className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
                    <Kpi label={t.products.col.price} value={o.price ? rangeText(o.price, rp) : null} />
                    <Kpi
                      label={t.products.col.commission}
                      value={o.commission ? rangeText(o.commission, rp) : o.commissionPct ? <PctBadge value={o.commissionPct.lo} hi={o.commissionPct.hi} /> : o.noOffer ? t.products.noOfferShort : null}
                      extra={o.commission && o.commissionPct ? <PctBadge value={o.commissionPct.lo} hi={o.commissionPct.hi} className="mt-0.5" /> : undefined}
                      tone={o.commission ? 'ok' : undefined}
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
              <dl className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2">
                <Stat label={d.statVideos} value={loaded ? stats.videos : '–'} />
                <Stat label={d.statShopee} value={loaded ? stats.shopee : '–'} className="text-shopee" />
                <Stat label={d.statTiktok} value={loaded ? stats.tiktok : '–'} className="text-tiktok" />
                <Stat label={d.statToPost} value={loaded ? stats.toPost : '–'} />
              </dl>
              <div className="flex flex-wrap items-center gap-2">
                {p.url && (
                  <Button asChild variant="outline" size="sm">
                    <a href={p.url} target="_blank" rel="noreferrer">
                      <ExternalLink /> {t.products.openOnShopee}
                    </a>
                  </Button>
                )}
                {o.posts > 0 && <span className="text-xs text-muted-foreground">{d.reported(o.posts)}</span>}
                {canEdit && <DeleteButton p={p} />}
              </div>
            </div>
          </CardContent>
        </Card>

        <Section id="videos" title={d.videosSection}>
          <Videos key={linkFilter?.linkId ?? ''} product={p} links={p.links ?? []} linkFilter={linkFilter} onClearLink={() => setLinkFilter(null)} />
        </Section>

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

        <Section title={d.linksSection}>
          <ProductLinks product={p} onSeeAll={seeAllOfLink} />
        </Section>
      </Page>
    </>
  )
}

function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <Card id={id} className="scroll-mt-4 gap-3 py-4 md:py-5">
      <h2 className="px-4 text-base font-medium md:px-5">{title}</h2>
      <CardContent className="px-4 md:px-5">{children}</CardContent>
    </Card>
  )
}

function Kpi({ label, value, extra, tone, tip }: { label: string; value: ReactNode; extra?: ReactNode; tone?: 'ok'; tip?: string }) {
  return (
    <div className="grid content-start gap-0.5 rounded-lg bg-surface-high px-3 py-2.5" title={tip}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="grid min-w-0">
        <span className={cn('text-base leading-6 font-medium text-pretty tabular-nums @4xl/main:text-lg', value == null && 'text-muted-foreground/60', tone === 'ok' && 'text-ok')}>{value ?? '–'}</span>
        {extra && <span className="justify-self-start text-xs text-muted-foreground">{extra}</span>}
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

function Stat({ label, value, className }: { label: string; value: number | string; className?: string }) {
  return (
    <div className="flex flex-row-reverse flex-wrap items-baseline justify-end gap-1.5 rounded-lg bg-surface-high px-3 py-2">
      <dt className="min-w-0 text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('text-base font-medium tabular-nums', className)}>{value}</dd>
    </div>
  )
}

/** The edits made with this product: count pills by stage, then a wrapping grid of thumbnails. */
function Videos({ product, links, linkFilter, onClearLink }: { product: Product; links: ProductLink[]; linkFilter: LinkFilter | null; onClearLink: () => void }) {
  const t = useT()
  const byJob = useLinksByJob(links)
  const { data: allJobs = [], isLoading } = useJobs(product.id)
  const jobs = linkFilter ? allJobs.filter((j) => linkFilter.jobIds.has(j.id)) : allJobs
  const counts = stageCounts(jobs)
  const [picked, setPicked] = useState<StageTab | null>(null)
  const [showAll, setShowAll] = useState(false)
  const tab: StageTab = picked ?? (counts.review > 0 ? 'review' : counts.ready > 0 ? 'ready' : 'all')
  if (isLoading) return <p className="text-sm text-muted-foreground">{t.common.loading}</p>
  const list = inStage(jobs, tab)
  const shown = showAll ? list : list.slice(0, VIDEOS_SHOWN)
  return (
    <div className="grid gap-3">
      {linkFilter && (
        <button
          type="button"
          onClick={onClearLink}
          title={t.products.clearLinkFilter}
          aria-label={`${t.products.linkChip(linkFilter.label)}: ${t.products.clearLinkFilter}`}
          className="flex h-11 w-fit max-w-full items-center gap-2 rounded-full border border-primary bg-primary/10 px-3 text-sm md:h-10"
        >
          <span className="truncate">{t.products.linkChip(linkFilter.label)}</span>
          <span aria-hidden>✕</span>
        </button>
      )}
      {linkFilter && linkFilter.others > 0 && <p className="text-xs text-muted-foreground">{t.products.otherProductsCarry(linkFilter.others)}</p>}
      <ScrollRow active={tab} className="min-w-0" innerClassName="gap-2">
        <div role="tablist" aria-label={t.products.detail.videosSection} className="flex gap-2">
          {STAGE_TABS.map((k) => {
            const on = tab === k
            return (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={on}
                data-active={on}
                onClick={() => (setPicked(k), setShowAll(false))}
                className={cn(
                  'flex h-11 shrink-0 items-center gap-2 rounded-full border px-3 text-sm md:h-10',
                  on ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {k === 'all' ? t.stages.all : t.stages.stage[k]}
                <span className={cn('rounded-full px-1.5 text-xs tabular-nums', on ? 'bg-primary-foreground/20' : 'bg-muted')}>{counts[k]}</span>
              </button>
            )
          })}
        </div>
      </ScrollRow>
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.products.detail.noJobs}</p>
      ) : (
        <ul className="flex flex-wrap gap-3">
          {shown.map((j) => (
            <VideoTile key={j.id} j={j} product={product} links={byJob.get(j.id) ?? []} />
          ))}
        </ul>
      )}
      {!showAll && list.length > VIDEOS_SHOWN && (
        <button type="button" onClick={() => setShowAll(true)} className="flex h-11 w-fit items-center text-sm text-primary hover:underline md:h-10">
          {t.products.detail.seeAll(list.length)} →
        </button>
      )}
    </div>
  )
}

function VideoTile({ j, product, links }: { j: Job; product: Product; links: ProductLink[] }) {
  const t = useT()
  const name = j.video_id ?? jobTitle(j)
  return (
    <li className="grid w-20 content-start gap-1 md:w-24">
      <Link to={`/jobs/${j.id}`} className="grid gap-1 rounded-lg hover:text-primary">
        <Thumb src={jobThumbUrl(j)} className="aspect-[9/16] w-full rounded-md" />
        <span className="truncate text-xs font-medium">{name}</span>
        {j.account_name && <span className="truncate text-xs text-muted-foreground">{j.account_name}</span>}
      </Link>
      {links.length > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" aria-label={t.products.videoLinks(name)} className="flex h-7 w-fit items-center gap-1 rounded-md text-xs text-primary hover:underline">
              <Link2 className="size-3.5 shrink-0" aria-hidden />
              {t.products.nLinks(links.length)}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="grid w-96 max-w-[calc(100vw-2rem)] gap-2 p-3">
            <p className="text-xs text-muted-foreground">{t.products.videoLinks(name)}</p>
            <ul className="grid divide-y">
              {links.map((l) => (
                <VideoLinkCard key={l.id} link={l} product={product} />
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      )}
    </li>
  )
}

/** One link in a video's link list: photo, two-line title, seller and price, commission, then copy and open. */
function VideoLinkCard({ link, product }: { link: ProductLink; product: Product }) {
  const t = useT()
  const label = linkName(link, t)
  const s = link.stats ?? {}
  const where = [link.platform === 'shopee' ? 'Shopee' : 'TikTok', link.seller].filter(Boolean).join(' · ')
  const nums = [s.price != null ? rp(s.price) : '', link.platform === 'shopee' ? statLine(s, t, { pct: false }) : ''].filter(Boolean).join(' · ')
  const pctVal = link.platform === 'shopee' && !s.no_offer && s.commission_pct != null ? s.commission_pct : null
  return (
    <li className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0">
      <LinkPhoto link={link} product={product} className="aspect-square size-11 shrink-0 rounded-md" />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="line-clamp-2 text-sm leading-snug font-medium" title={label}>{label}</span>
        <span className="truncate text-xs text-muted-foreground" title={link.url}>{where}</span>
        {(pctVal !== null || nums) && (
          <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground tabular-nums">
            {pctVal !== null && <PctBadge value={pctVal} />}
            {nums}
          </span>
        )}
      </div>
      <div className="flex shrink-0 gap-1">
        <Button
          size="icon"
          variant="ghost"
          className="size-9"
          aria-label={`${t.common.copy}: ${label}`}
          title={t.common.copy}
          onClick={async (e) => {
            const ok = await copyText(link.url, e.currentTarget.closest('[data-slot="popover-content"]') as HTMLElement | null)
            if (ok) toast.success(t.common.copied)
            else toast.error(t.products.linkCopyFailed)
          }}
        >
          <Copy />
        </Button>
        <Button size="icon" variant="ghost" className="size-9" asChild>
          <a href={link.url} target="_blank" rel="noreferrer" aria-label={`${t.common.open}: ${label}`} title={t.common.open}>
            <ExternalLink />
          </a>
        </Button>
      </div>
    </li>
  )
}
