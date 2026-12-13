import { useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, UploadCloud } from 'lucide-react'
import { Fragment, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { DateRangePicker, useRangeChoice } from '@/components/DateRangePicker'
import { SearchBox } from '@/components/SearchBox'
import { Empty, jobThumbUrl, Page, PageHeader, Thumb } from '@/components/common'
import { DownloadButton, NeedsAccount } from '@/components/DownloadButton'
import { ProductName } from '@/components/upload/ProductName'
import { StateTabs } from '@/components/upload/StateTabs'
import { ReportPanel } from '@/components/upload/ReportPanel'
import { CaptionPanel } from '@/components/upload/CaptionPanel'
import { ProductPicker } from '@/components/upload/ProductPicker'
import { ReportButtons, TAP } from '@/components/upload/ReportButtons'
import { UploadCard } from '@/components/upload/UploadCard'
import { downloadsText, facts, ReportChips, StateBadge, when } from '@/components/upload/UploadParts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Segmented } from '@/components/Segmented'
import { AccountFilter } from '@/components/AccountFilter'
import { usePageAccount, useUploadList } from '@/lib/activeAccount'
import { jobTitle, type Platform, type UploadVideo } from '@/lib/api'
import { anyPending } from '@/lib/captionPanel'
import { listRange, LIST_PRESETS } from '@/lib/dateRange'
import { useT } from '@/lib/i18n'
import { filterUploads, uploadProducts } from '@/lib/listSearch'
import { firstDir, isSortKey, postedAt, sortLabel, sortUploads, type SortDir, type SortKey } from '@/lib/uploadSort'
import { groupByProduct, saveView, savedView, type ProductGroup, type UploadView } from '@/lib/uploadGroups'
import { afterReport, countStates, inTab, isStateTab, type StateTab } from '@/lib/uploadState'
import { cn } from '@/lib/utils'

/** Solid labels, dark text on each colour so they read at a glance. */
const LIT_ROW: Record<Platform, string> = { shopee: 'bg-shopee/15', tiktok: 'bg-tiktok/15' }
const LIT_CELL: Record<Platform, string> = {
  shopee: 'bg-linear-to-r from-shopee/15 to-shopee/15',
  tiktok: 'bg-linear-to-r from-tiktok/15 to-tiktok/15',
}
const POLL_MS = 5000
const LIT_MS = 1400
const SORT_KEY = 'upload-sort'
type Lit = { id: string; platform: Platform }

type Sort = { key: SortKey; dir: SortDir }
function savedSort(): Sort {
  try {
    const s = JSON.parse(localStorage.getItem(SORT_KEY) ?? '') as Sort
    if (isSortKey(s.key) && (s.dir === 'asc' || s.dir === 'desc')) return s
  } catch { /* none saved */ }
  return { key: 'ready', dir: 'desc' }
}

export default function Upload() {
  const t = useT()
  const qc = useQueryClient()
  const [account, setAccount] = usePageAccount()
  // the pill and the product live in the URL, so going back from a video lands on the same pill
  const [params, setParams] = useSearchParams()
  const q0 = params.get('state')
  const state: StateTab = isStateTab(q0) ? q0 : 'ready'
  const product = params.get('product') || 'all'
  const setParam = (key: string, value: string, fallback: string) =>
    setParams(
      (cur) => {
        const n = new URLSearchParams(cur)
        if (value === fallback) n.delete(key)
        else n.set(key, value)
        return n
      },
      { replace: true },
    )
  const setState = (v: StateTab) => setParam('state', v, 'ready')
  const setProduct = (v: string) => setParam('product', v, 'all')
  const [view, setViewState] = useState<UploadView>(savedView)
  const [search, setSearch] = useState('')
  const [rangeChoice, setRangeChoice] = useRangeChoice('upload-range', { fallback: { preset: 'all' }, presets: LIST_PRESETS })
  const [sort, setSortState] = useState<Sort>(savedSort)
  const [report, setReport] = useState<{ id: string; platform: Platform } | null>(null)
  const [lit, setLit] = useState<Lit | null>(null)
  // captions are written in the background: look again while one is
  const { data, dataUpdatedAt, isLoading, error } = useUploadList(account, 'all', (d) => (anyPending(d?.videos) ? POLL_MS : false))
  const refresh = () => qc.invalidateQueries({ queryKey: ['upload'] })
  // A saved report lights its row first; the list refreshes after (the row may then leave the filter).
  useEffect(() => {
    if (!lit) return
    const t = setTimeout(() => {
      setLit(null)
      qc.invalidateQueries({ queryKey: ['upload'] })
    }, LIT_MS)
    return () => clearTimeout(t)
  }, [lit, qc])
  const setSort = (s: Sort) => {
    setSortState(s)
    localStorage.setItem(SORT_KEY, JSON.stringify(s))
  }
  /** A column header: the first click sorts by it, the next one flips the direction. */
  const sortBy = (key: SortKey) => setSort(sort.key === key ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: firstDir(key) })
  const setView = (v: UploadView) => {
    setViewState(v)
    saveView(v)
  }
  const filtered = filterUploads(data?.videos ?? [], search, listRange(rangeChoice, dataUpdatedAt / 1000), product)
  const counts = countStates(filtered)
  const videos = sortUploads(inTab(filtered, state), sort.key, sort.dir)
  const tabLabel = state === 'all' ? t.common.all : t.upload.state[state]
  const groups = view === 'product' ? groupByProduct(videos, filtered) : null
  const products = uploadProducts(data?.videos ?? [])
  const open = videos.find((v) => v.id === report?.id)
  const onReport = (id: string) => (platform: Platform) => setReport({ id, platform })

  return (
    <>
      <PageHeader title={t.upload.title} sub={t.upload.sub} />
      <Page className="grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <SearchBox value={search} onChange={setSearch} placeholder={t.common.searchVideos} className="col-span-2 w-full md:min-w-60 md:flex-1" />
          <AccountFilter value={account} onChange={setAccount} label={t.upload.account} className="w-full min-w-0 sm:w-44 sm:flex-none" />
          <ProductPicker products={products} value={product} onChange={setProduct} className="w-full min-w-0 sm:w-56 sm:flex-none" />
          <div className="col-span-2 sm:col-span-1">
            <DateRangePicker value={rangeChoice} onChange={setRangeChoice} presets={LIST_PRESETS} />
          </div>
        </div>
        {data && (
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
            <StateTabs value={state} counts={counts} onChange={setState} />
            <Segmented
              value={view}
              onChange={setView}
              label={t.upload.view.label}
              options={[
                { value: 'list', label: t.upload.view.list },
                { value: 'product', label: t.upload.view.product },
              ]}
              className="sm:ml-auto sm:w-64 sm:shrink-0"
            />
          </div>
        )}
        {isLoading && <p className="text-sm text-muted-foreground">{t.common.loading}</p>}
        {error && <p className="text-sm text-bad">{(error as Error).message}</p>}
        {data && videos.length === 0 && (
          <Empty
            icon={<UploadCloud className="size-8" />}
            title={data.videos.length === 0 ? t.upload.emptyTitle : filtered.length === 0 ? t.upload.noMatch : t.upload.emptyTab(tabLabel)}
          >
            {data.videos.length === 0 ? t.upload.emptyBody : filtered.length === 0 ? t.upload.noMatchBody : t.upload.emptyTabBody}
          </Empty>
        )}
        {videos.length > 0 && (
          <>
            <div className="grid gap-3 md:hidden">
              {(groups ?? [null]).map((g) => (
                <Fragment key={g ? (g.id ?? 'none') : 'all'}>
                  {g && <GroupHead g={g} className="px-1 pt-2" />}
                  {(g ? g.rows : videos).map((v) => (
                    <UploadCard key={v.id} v={v} lit={lit?.id === v.id ? lit.platform : null} onDone={refresh} onReport={onReport(v.id)} />
                  ))}
                </Fragment>
              ))}
            </div>
            <div className="hidden md:block">
              <UploadTable videos={videos} groups={groups} sort={sort} lit={lit} onSort={sortBy} onDone={refresh} onReport={onReport} />
            </div>
          </>
        )}
      </Page>
      {open && report && (
        <ReportPanel
          key={`${open.id}-${report.platform}`}
          video={open}
          platform={report.platform}
          limit={data?.limits[report.platform] ?? null}
          onClose={() => setReport(null)}
          onSaved={(kind) => (kind === 'saved' ? setLit({ id: open.id, platform: report.platform }) : refresh())}
        />
      )}
    </>
  )
}

/** The heading of one product group: photo, linked name, and how many of its videos are posted where. */
function GroupHead({ g, className }: { g: ProductGroup<UploadVideo>; className?: string }) {
  const t = useT()
  return (
    <div className={cn('flex min-w-0 items-center gap-2 text-sm', className)}>
      {g.id && (
        <img
          src={`/api/products/${g.id}/photo`}
          alt=""
          className="size-6 shrink-0 rounded object-cover"
          onError={(e) => {
            e.currentTarget.style.display = 'none'
          }}
        />
      )}
      {g.id ? <ProductName id={g.id} name={g.name} className="font-semibold" /> : <span className="truncate font-semibold">{t.upload.noProductGroup}</span>}
      <span className="shrink-0 text-xs text-muted-foreground">{t.upload.groupCounts(g.counts.notPosted, g.counts.shopee, g.counts.tiktok)}</span>
    </div>
  )
}

/** A sortable column header: shows which way the table is sorted when it is the sort column. */
function Head({ k, sort, onSort, children }: { k: SortKey; sort: Sort; onSort: (k: SortKey) => void; children: React.ReactNode }) {
  const t = useT()
  const on = sort.key === k
  const Icon = !on ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className="px-2.5 py-2 font-medium">
      <button type="button" onClick={() => onSort(k)} title={t.upload.sortBy(sortLabel(k))} className={cn('inline-flex items-center gap-1 rounded whitespace-nowrap hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', on && 'text-foreground')}>
        {children}
        <Icon className={cn('size-3.5', !on && 'opacity-40')} />
      </button>
    </th>
  )
}

/** One line per video, sorted by clicking a column header. Narrow screens scroll it sideways. */
function UploadTable({ videos, groups, sort, lit, onSort, onDone, onReport }: { videos: UploadVideo[]; groups: ProductGroup<UploadVideo>[] | null; sort: Sort; lit: Lit | null; onSort: (k: SortKey) => void; onDone: () => void; onReport: (id: string) => (p: Platform) => void }) {
  const t = useT()
  const h = { sort, onSort }
  const [shown, setShown] = useState<Set<string>>(new Set())
  const toggle = (id: string) =>
    setShown((s) => {
      const n = new Set(s)
      if (!n.delete(id)) n.add(id)
      return n
    })
  return (
    <Card className="relative overflow-x-auto py-0">
      <table className="w-full min-w-[980px] text-sm">
        <thead className="border-b text-left text-xs text-muted-foreground">
          <tr>
            <th className="w-14 px-2.5 py-2">
              <span className="sr-only">{t.upload.col.cover}</span>
            </th>
            <Head k="file" {...h}>{t.upload.col.file}</Head>
            <Head k="video_id" {...h}>{t.upload.col.videoId}</Head>
            <Head k="product" {...h}>{t.upload.col.product}</Head>
            <Head k="state" {...h}>{t.upload.col.status}</Head>
            <Head k="ready" {...h}>{t.upload.col.ready}</Head>
            <Head k="posted" {...h}>{t.upload.col.posted}</Head>
            <th className="sticky right-0 z-10 border-l bg-card px-2.5 py-2 text-right font-medium">
              <span className="sr-only">{t.upload.col.actions}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {(groups ?? [null]).map((g) => (
            <Fragment key={g ? (g.id ?? 'none') : 'all'}>
              {g && (
                <tr className="border-b bg-muted/50">
                  <td colSpan={8} className="px-2.5 py-2">
                    <GroupHead g={g} />
                  </td>
                </tr>
              )}
              {(g ? g.rows : videos).map((v) => {
            const posted = postedAt(v)
            const glow = lit?.id === v.id ? lit.platform : null
            const state = glow ? afterReport(v.state, glow) : v.state
            return (
              <Fragment key={v.id}>
              <tr className={cn('group border-b align-top transition-colors duration-500 ease-out last:border-0', glow ? LIT_ROW[glow] : 'hover:bg-muted/40')}>
                <td className="px-2.5 py-2">
                  <Link to={`/jobs/${v.id}`} className="block w-12 overflow-hidden rounded-md ring-primary focus-visible:ring-2" aria-label={t.upload.openName(jobTitle(v))}>
                    <Thumb src={jobThumbUrl(v)} className="aspect-[9/16] w-full" />
                  </Link>
                </td>
                <td className="max-w-52 min-w-36 px-2.5 py-2">
                  <Link to={`/jobs/${v.id}`} className="block truncate font-semibold hover:text-primary">
                    {jobTitle(v)}
                  </Link>
                  <p className="text-xs tabular-nums text-muted-foreground">{facts(v).join(' · ')}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {v.account_name ? <span className="text-foreground/90">{v.account_name}</span> : <NeedsAccount className="text-xs" />}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground" title={downloadsText(v, t)}>
                    {downloadsText(v, t)}
                  </p>
                </td>
                <td className="px-2.5 py-2 font-mono text-xs whitespace-nowrap text-muted-foreground">{v.video_id ?? '–'}</td>
                <td className="max-w-60 px-2.5 py-2">
                  <ProductName id={v.product_id} name={v.product_name} />
                  {v.cover?.title && (
                    <p className="truncate text-xs text-muted-foreground" title={[v.cover.title, v.cover.tagline].filter(Boolean).join(' · ')}>
                      {t.upload.coverTitle(v.cover.title)}
                    </p>
                  )}
                </td>
                <td className="px-2.5 py-2">
                  <div className="grid min-w-max gap-1">
                    <StateBadge key={state} state={state} pop={!!glow} noTiktok={v.posts.tiktok?.ok === false} />
                    <ReportChips v={v} />
                  </div>
                </td>
                <td className="px-2.5 py-2 text-xs whitespace-nowrap tabular-nums text-muted-foreground">{v.ready_at ? when(v.ready_at) : '–'}</td>
                <td className="px-2.5 py-2 text-xs whitespace-nowrap tabular-nums text-muted-foreground">{posted ? when(posted) : '–'}</td>
                {/* stays on screen while a phone scrolls the table sideways */}
                <td
                  className={cn(
                    'sticky right-0 z-10 border-l bg-card px-2.5 py-2 transition-colors duration-500 ease-out',
                    glow ? LIT_CELL[glow] : 'group-hover:bg-linear-to-r group-hover:from-muted/40 group-hover:to-muted/40',
                  )}
                >
                  {v.account_id ? (
                    <div className="ml-auto grid w-40 grid-cols-2 gap-2 md:w-44 [&>*:first-child]:col-span-2">
                      <DownloadButton compact className={TAP} job={{ id: v.id, status: v.status, n_thumbs: v.has_cover ? 1 : 0, download_name: v.download_name }} onDone={onDone} />
                      <Button size="sm" variant="ghost" className={cn(TAP, 'col-span-2')} aria-expanded={shown.has(v.id)} onClick={() => toggle(v.id)}>
                        {shown.has(v.id) ? t.upload.caption.hide : t.upload.caption.show}
                        <ChevronDown className={cn('transition-transform', shown.has(v.id) && 'rotate-180')} />
                      </Button>
                      <ReportButtons v={v} lit={glow} onReport={onReport(v.id)} />
                    </div>
                  ) : (
                    <div className="ml-auto grid w-40 gap-2 md:w-44">
                      <Button size="sm" variant="ghost" className={TAP} aria-expanded={shown.has(v.id)} onClick={() => toggle(v.id)}>
                        {shown.has(v.id) ? t.upload.caption.hide : t.upload.caption.show}
                        <ChevronDown className={cn('transition-transform', shown.has(v.id) && 'rotate-180')} />
                      </Button>
                      <p className="text-right">
                        <NeedsAccount className="text-xs" />
                      </p>
                    </div>
                  )}
                </td>
              </tr>
              {shown.has(v.id) && (
                <tr className="border-b bg-muted/20 last:border-0">
                  <td colSpan={8} className="px-4 py-3">
                    <div className="max-w-2xl">
                      <CaptionPanel v={v} />
                    </div>
                  </td>
                </tr>
              )}
              </Fragment>
            )
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </Card>
  )
}
