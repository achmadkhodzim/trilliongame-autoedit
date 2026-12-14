import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownUp, ArrowLeft, Camera, CircleAlert, ExternalLink, Link2, Loader2, PackageSearch, Pencil, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Empty, jobThumbUrl, Page, PageHeader, Thumb } from '@/components/common'
import { useLinksByJob, type LinkFilter } from '@/components/products/LinkVideos'
import { JobLinksPopover } from '@/components/products/VideoLinks'
import { ProductLinks } from '@/components/products/ProductLinks'
import { CoverTitleEditor, FileNameField, PhotoPreview, photoUrl, productLabel, TitleReview, usePhotoUpload } from '@/components/products/ProductParts'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ScrollRow } from '@/components/ScrollRow'
import { Segmented } from '@/components/Segmented'
import { SortHead } from '@/components/SortHead'
import { T_CELL, T_HEAD, T_NUM, T_ROW, T_WRAP } from '@/components/commission/tableStyle'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { uploadQuery, useActiveAccount, useProducts } from '@/lib/activeAccount'
import { api, fmtSec, jobTitle, PLATFORM_NAMES, type Job, type Product, type ProductLink, type UploadVideo } from '@/lib/api'
import { fmtDate, fmtDateTime, fmtNumber, useT } from '@/lib/i18n'
import { useCanEditProducts } from '@/lib/me'
import { count, rangeText, rp, summarize } from '@/lib/productTable'
import { cn } from '@/lib/utils'
import { inStage, postedVideos, postStats, STAGE_TABS, stageCounts, type StageTab } from '@/lib/videoStage'
import { readVideoView, sortVideos, VIDEO_SORTS, VIDEO_VIEW_KEY, type VideoSortDir, type VideoSortKey, type VideoView } from '@/lib/productVideos'
import { postedAt } from '@/lib/uploadSort'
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
  const d = t.products.detail
  const [active] = useActiveAccount()
  const uq = uploadQuery(active, 'all') // the Upload page's list: posts, cover text
  const uploads = useQuery({ queryKey: uq.key, queryFn: () => api.get<{ videos: UploadVideo[] }>(uq.url) })
  const [sort, setSort] = useState<{ key: VideoSortKey; dir: VideoSortDir }>({ key: 'posted', dir: 'desc' })
  const [view, setView] = useState<VideoView>(() => readVideoView(localStorage.getItem(VIDEO_VIEW_KEY)))
  const pickView = (v: VideoView) => (setView(v), localStorage.setItem(VIDEO_VIEW_KEY, v))
  if (isLoading) return <p className="text-sm text-muted-foreground">{t.common.loading}</p>
  const byId = new Map((uploads.data?.videos ?? []).map((v) => [v.id, v]))
  const rows: VideoRow[] = inStage(jobs, tab).map((j) => {
    const up = byId.get(j.id)
    return { id: j.id, job: j, up, created: j.created, video_id: j.video_id ?? null, duration: j.stats?.duration_out ?? null, posted: up ? postedAt(up) : null }
  })
  const list = sortVideos(rows, sort.key, sort.dir)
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
      {list.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Select value={sort.key} onValueChange={(k) => setSort({ key: k as VideoSortKey, dir: 'desc' })}>
            <SelectTrigger className="h-10 w-auto gap-2" aria-label={d.sortVideosBy}>
              <ArrowDownUp className="size-4 text-muted-foreground" aria-hidden />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VIDEO_SORTS.map((k) => (
                <SelectItem key={k} value={k}>{d.videoSort[k]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Segmented<VideoView>
            value={view}
            onChange={pickView}
            label={d.videoView}
            className="w-56 max-w-none"
            options={[{ value: 'cards', label: d.viewCards }, { value: 'table', label: d.viewTable }]}
          />
        </div>
      )}
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">{d.noJobs}</p>
      ) : view === 'table' ? (
        <VideoTable rows={shown} byJob={byJob} sort={sort} onSort={(k) => setSort((s) => ({ key: k, dir: s.key === k && s.dir === 'desc' ? 'asc' : 'desc' }))} />
      ) : (
        <ul className="flex flex-wrap gap-3">
          {shown.map((r) => (
            <VideoTile key={r.id} r={r} links={byJob.get(r.id) ?? []} />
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

interface VideoRow { id: string; job: Job; up: UploadVideo | undefined; created: number; video_id: string | null; duration: number | null; posted: number | null }

/** Open-the-post buttons, Shopee first. */
function OpenPosts({ up }: { up: UploadVideo | undefined }) {
  const t = useT()
  const vids = postedVideos(up?.posts)
  if (vids.length === 0) return null
  return (
    <div className={cn('grid gap-1', vids.length > 1 && 'grid-cols-2')}>
      {vids.map((v) => (
        <a key={v.platform} href={v.url} target="_blank" rel="noreferrer" title={t.upload.openVideo(PLATFORM_NAMES[v.platform])} className="flex min-h-9 min-w-0 items-center justify-center gap-1 rounded-md border px-1.5 text-xs font-medium hover:bg-foreground/5 hover:text-primary">
          <ExternalLink className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{PLATFORM_NAMES[v.platform]}</span>
        </a>
      ))}
    </div>
  )
}

function LinksButton({ jobId, name, n }: { jobId: string; name: string; n: number }) {
  const t = useT()
  if (n === 0) return null
  return (
    <JobLinksPopover jobId={jobId} title={t.products.videoLinks(name)}>
      <button type="button" aria-label={t.products.videoLinks(name)} className="flex h-7 w-fit items-center gap-1 rounded-md text-xs whitespace-nowrap text-primary hover:underline">
        <Link2 className="size-3.5 shrink-0" aria-hidden />
        {t.products.nLinks(n)}
      </button>
    </JobLinksPopover>
  )
}

const day = (ts: number) => fmtDate(ts, { day: 'numeric', month: 'short' })

function VideoTile({ r, links }: { r: VideoRow; links: ProductLink[] }) {
  const t = useT()
  const d = t.products.detail
  const j = r.job
  const name = j.video_id ?? jobTitle(j)
  const cover = r.up?.cover?.title
  return (
    <li className="grid w-28 content-start gap-1 md:w-32">
      <Link to={`/jobs/${j.id}`} className="grid gap-1 rounded-lg hover:text-primary">
        <Thumb src={jobThumbUrl(j)} className="aspect-[9/16] w-full rounded-md" />
        <span className="truncate text-xs font-medium">
          {name}
          {r.duration != null && <span className="font-normal text-muted-foreground"> · {fmtSec(r.duration)}</span>}
        </span>
      </Link>
      {j.account_name && <span className="truncate text-xs text-muted-foreground">{j.account_name}</span>}
      {cover && <span className="line-clamp-2 text-xs" title={cover}>{cover}</span>}
      {r.posted != null && <span className="truncate text-xs text-muted-foreground" title={fmtDateTime(r.posted)}>{d.uploadedOn(day(r.posted))}</span>}
      <OpenPosts up={r.up} />
      <LinksButton jobId={j.id} name={name} n={links.length} />
    </li>
  )
}

/** The same videos as rows; the video, length and upload date columns sort. */
function VideoTable({ rows, byJob, sort, onSort }: { rows: VideoRow[]; byJob: Map<string, ProductLink[]>; sort: { key: VideoSortKey; dir: VideoSortDir }; onSort: (k: VideoSortKey) => void }) {
  const t = useT()
  const d = t.products.detail
  const h = { sort, onSort }
  return (
    <div className={cn(T_WRAP, 'relative min-w-0')}>
      <table className="w-full min-w-[760px] text-sm">
        <thead className={T_HEAD}>
          <tr>
            <SortHead k="video_id" label={d.colVideo} className="pl-3" {...h} />
            <th scope="col" className="px-3 text-left font-medium">{d.colCover}</th>
            <SortHead k="duration" label={d.videoSort.duration} numeric {...h} />
            <th scope="col" className="px-3 text-left font-medium">{d.colPostedOn}</th>
            <SortHead k="posted" label={d.videoSort.posted} {...h} />
            <th scope="col" className="px-3 text-left font-medium">{d.colLinks}</th>
            <th scope="col" className="px-3"><span className="sr-only">{d.openVideo}</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const j = r.job
            const name = j.video_id ?? jobTitle(j)
            const cover = r.up?.cover?.title
            const on = postedVideos(r.up?.posts).map((v) => PLATFORM_NAMES[v.platform])
            return (
              <tr key={r.id} className={T_ROW}>
                <td className={T_CELL}>
                  <Link to={`/jobs/${j.id}`} className="flex items-center gap-2.5 hover:text-primary">
                    <Thumb src={jobThumbUrl(j)} className="aspect-[9/16] w-9 shrink-0 rounded" />
                    <span className="grid min-w-0">
                      <span className="font-medium">{name}</span>
                      {j.account_name && <span className="truncate text-xs text-muted-foreground">{j.account_name}</span>}
                    </span>
                  </Link>
                </td>
                <td className={cn(T_CELL, 'max-w-64')}>
                  {cover ? <span className="line-clamp-2" title={cover}>{cover}</span> : <span className="text-muted-foreground">–</span>}
                </td>
                <td className={T_NUM}>{fmtSec(r.duration)}</td>
                <td className={cn(T_CELL, 'whitespace-nowrap')}>{on.length ? on.join(' · ') : <span className="text-muted-foreground">–</span>}</td>
                <td className={cn(T_CELL, 'whitespace-nowrap tabular-nums')}>{r.posted != null ? fmtDateTime(r.posted) : <span className="text-muted-foreground">–</span>}</td>
                <td className={T_CELL}>
                  <LinksButton jobId={j.id} name={name} n={(byJob.get(r.id) ?? []).length} />
                </td>
                <td className={cn(T_CELL, 'w-36')}>
                  <OpenPosts up={r.up} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
