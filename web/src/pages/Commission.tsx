import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Coins, Loader2, MoreVertical, Pencil, SlidersHorizontal, Trash2, Upload, X } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Calendar } from '@/components/commission/Calendar'
import { ChartsSection } from '@/components/commission/ChartsSection'
import { CommissionTables } from '@/components/commission/CommissionTables'
import { DailyTable } from '@/components/commission/DailyTable'
import { StorePanel } from '@/components/commission/StorePanel'
import { csvDate, Tiles } from '@/components/commission/Tiles'
import { UploadDialog } from '@/components/commission/UploadDialog'
import { Empty, Page, PageHeader } from '@/components/common'
import { PeriodPicker } from '@/components/commission/PeriodPicker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useActiveAccount } from '@/lib/activeAccount'
import { api, ApiError } from '@/lib/api'
import {
  activeFilterCount,
  dateShape,
  dayRange,
  l2Options,
  monthBounds,
  monthDays,
  monthOfCsv,
  PCT_PRESETS,
  parsePctParam,
  pctParam,
  pctPresetKey,
  periodDays,
  ratePct,
  STATUSES,
  summaryUrl,
  type Channel,
  type CommissionFilters,
  type CommissionSource,
  type CommissionSummary,
  type Period,
  type UploadResult,
  type YearMonth,
} from '@/lib/commission'
import { dayKey } from '@/lib/dateRange'
import { fmtDate, timeAgo, useLang, useT } from '@/lib/i18n'
import { useIsSm } from '@/lib/useIsSm'
import { cn } from '@/lib/utils'

const PEEK_KEY = 'commission-peek'
const PEEK_TTL = 7200 // seconds; the server forgets a peek after 2 hours
const ALL = '__all__' // a Select item can't have an empty value

/** The file name of the quick look this browser made, while the server still holds it. */
function readPeek(): string | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(PEEK_KEY) ?? '') as { name: string; at: number }
    return Date.now() / 1000 - p.at < PEEK_TTL ? p.name : null
  } catch {
    return null
  }
}

const CHANNELS: Channel[] = ['live', 'video', 'social', 'other']
const PERIOD_KEY = 'commission-period'

/** The picked period, kept in this browser; All by default. */
function usePeriod(): [Period, (p: Period) => void] {
  const [p, setP] = useState<Period>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PERIOD_KEY) ?? '') as Period
      if (['last', '7d', '15d', '30d', 'all', 'custom'].includes(saved.preset)) return saved
    } catch { /* none saved */ }
    return { preset: 'all' }
  })
  const set = (next: Period) => {
    setP(next)
    localStorage.setItem(PERIOD_KEY, JSON.stringify(next))
  }
  return [p, set]
}

export default function Commission() {
  const t = useT().commission
  const lang = useLang()
  const qc = useQueryClient()
  const [sp, setSp] = useSearchParams()
  const [active] = useActiveAccount()
  const [period, setPeriod] = usePeriod()

  const sources = useQuery({ queryKey: ['commission', 'sources'], queryFn: () => api.get<CommissionSource[]>('/api/commission/sources') })
  const list = sources.data ?? []
  const [peekName, setPeekName] = useState<string | null>(readPeek)
  const hasAccountSource = list.some((s) => s.account_id)

  // the source: the URL's if it exists, else the sidebar account's, else the first one
  const urlSource = sp.get('source')
  const known = (id: string | null) => !!id && (list.some((s) => s.id === id) || (id === 'all' && hasAccountSource) || (id === 'peek' && !!peekName))
  const fallback = (list.find((s) => s.account_id && s.account_id === active) ?? list[0])?.id ?? (peekName ? 'peek' : null)
  const source = known(urlSource) ? urlSource! : fallback
  const current = list.find((s) => s.id === source)
  const matchedFor = (id: string | null) => id === 'all' ? hasAccountSource : !!list.find((s) => s.id === id)?.account_id

  const patchParams = (fn: (n: URLSearchParams) => void) =>
    setSp((cur) => {
      const n = new URLSearchParams(cur)
      fn(n)
      return n
    }, { replace: true })
  const setSource = (id: string | null) =>
    patchParams((n) => {
      if (id) n.set('source', id)
      else n.delete('source')
      n.delete('store') // the tapped store belongs to the old source
      if (!matchedFor(id)) n.delete('mine') // no matching on this source: no stale "my products" filter
    })
  const setParam = (k: string, v: string | null) => patchParams((n) => (v ? n.set(k, v) : n.delete(k)))

  const pctParamText = sp.get('pct')
  const pct = useMemo(() => parsePctParam(pctParamText), [pctParamText])
  const matched = matchedFor(source)
  const buyer = sp.get('buyer') === 'new' || sp.get('buyer') === 'existing' ? (sp.get('buyer') as 'new' | 'existing') : undefined
  const channel = CHANNELS.find((c) => c === sp.get('channel'))

  // the calendar: the month replaces the date range (until is the first second of the next month, exclusive)
  const calendar = sp.get('view') === 'calendar'
  const monthText = /^(\d{4})-(\d{2})$/.exec(sp.get('month') ?? '')
  const [peekLast, setPeekLast] = useState<string | null>(null)
  const lastGuess = source === 'all' ? list.map((s) => s.last ?? '').sort().pop() || null : current?.last ?? null
  const month: YearMonth = monthText && +monthText[2] >= 1 && +monthText[2] <= 12
    ? { year: +monthText[1], month: +monthText[2] - 1 }
    : monthOfCsv(lastGuess) ?? { year: new Date().getFullYear(), month: new Date().getMonth() }
  const monthRange = (() => {
    const b = monthBounds(month.year, month.month)
    return { from: b.since, to: b.until }
  })()
  // the presets count back from the last day in the file (a quick look learns it from its first summary)
  const lastDay = (lastGuess ?? peekLast)?.slice(0, 10) ?? dayKey(new Date())
  const firstDay = (source === 'all' ? list.map((s) => s.first ?? '').filter(Boolean).sort()[0] : current?.first)?.slice(0, 10)
  const pickedDays = periodDays(period, lastDay)
  const range = calendar ? monthRange : pickedDays && dayRange(pickedDays)
  const filters: CommissionFilters | null = !source ? null : {
    source,
    range,
    shop_id: sp.get('shop_id') || undefined,
    l1: sp.get('l1') || undefined,
    l2: (sp.get('l1') && sp.get('l2')) || undefined,
    status: STATUSES.find((s) => s === sp.get('status')),
    offer: sp.get('offer') || undefined,
    buyer,
    channel,
    pct,
    mine: matched && sp.get('mine') === '1',
    unit: calendar ? 'day' : undefined,
  }
  const url = filters ? summaryUrl(filters, matched) : ''
  const summary = useQuery({
    queryKey: ['commission', 'summary', url],
    queryFn: () => api.get<CommissionSummary>(url),
    enabled: !!filters,
    retry: false,
    placeholderData: (prev) => prev,
  })

  // the quick look expired (or the server restarted): forget it and fall back to the default source
  const err = summary.error
  useEffect(() => {
    if (!(err instanceof ApiError) || err.code !== 'commission_peek_gone' || source !== 'peek') return
    sessionStorage.removeItem(PEEK_KEY)
    setPeekName(null)
    toast.error(t.states.peekGone)
    setSource(null) // no source in the URL: the default one
  }, [err])

  // ---- upload (the button, or a CSV dropped anywhere on the page)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')
  const onUploaded = (r: UploadResult, name: string) => {
    if (r.source === 'peek') {
      sessionStorage.setItem(PEEK_KEY, JSON.stringify({ name, at: Date.now() / 1000 }))
      setPeekName(name)
    }
    setSp((cur) => {
      const n = new URLSearchParams(cur)
      n.set('source', r.source)
      n.delete('mine') // a new source may have no matching until the list reloads
      n.delete('store')
      return n
    }, { replace: true })
    qc.invalidateQueries({ queryKey: ['commission'] })
  }

  // ---- source menu
  const [renaming, setRenaming] = useState(false)
  const [newName, setNewName] = useState('')
  const [deleting, setDeleting] = useState(false)
  const rename = useMutation({
    mutationFn: () => api.patch(`/api/commission/sources/${source}`, { name: newName.trim() }),
    onSuccess: () => {
      toast.success(t.renamed)
      setRenaming(false)
      qc.invalidateQueries({ queryKey: ['commission'] })
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t.states.sourceError),
  })
  const remove = useMutation({
    mutationFn: () => api.del(`/api/commission/sources/${source}`),
    onSuccess: () => {
      toast.success(t.deleted(current?.name ?? ''))
      setDeleting(false)
      setSource(null)
      qc.invalidateQueries({ queryKey: ['commission'] })
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t.states.sourceError),
  })

  // ---- header
  const data = summary.data
  const dataLast = data?.source.last ?? null
  useEffect(() => {
    if (source === 'peek' && dataLast && dataLast !== peekLast) setPeekLast(dataLast)
  }, [source, dataLast])
  const sourceName = source === 'peek' ? t.peekName(peekName ?? '') : source === 'all' ? t.allAccounts : current?.name ?? ''
  const last = data?.source.last ?? current?.last ?? null
  const first = data?.source.first ?? current?.first ?? null
  const span = (() => {
    if (!first || !last) return ''
    const [a, b] = [csvDate(first), csvDate(last)]
    const full = fmtDate(b, { day: 'numeric', month: 'short', year: 'numeric' }, lang)
    const shape = dateShape(a, b)
    return shape === 'day' ? full : shape === 'month' ? `${a.getDate()}–${full}` : `${fmtDate(a, { day: 'numeric', month: 'short' }, lang)} – ${full}`
  })()
  const sub = !source || !sourceName ? undefined : span ? t.sub(sourceName, span) : sourceName

  const loadingSources = sources.isLoading
  const noSources = !loadingSources && !list.length && !peekName
  const singleDay = !!range && range.to - range.from <= 86400
  const setView = (v: 'dash' | 'calendar') => setParam('view', v === 'calendar' ? 'calendar' : null)
  const pickDay = (key: string) => {
    setPeriod({ preset: 'custom', start: key, end: key })
    setParam('view', null)
  }

  // ---- filters
  const anyFilter = !!(filters?.shop_id || filters?.l1 || filters?.l2 || filters?.status || filters?.offer || filters?.buyer || filters?.channel || filters?.pct || filters?.mine)
  const clearAll = () => patchParams((n) => ['shop_id', 'l1', 'l2', 'status', 'offer', 'buyer', 'channel', 'pct', 'mine', 'store'].forEach((k) => n.delete(k)))
  // channels with orders only; the whole group stays hidden while at most one channel has orders and none is picked
  const withOrders = (data?.channels ?? []).filter((c) => c.orders > 0 || channel === c.channel)
  const showChannels = withOrders.length > 1 || !!channel

  const presetKey = pctPresetKey(pct)
  const exactPct = !!pct && presetKey == null
  const filterCount = filters ? activeFilterCount(filters) : 0
  const sm = useIsSm()
  const [sheetOpen, setSheetOpen] = useState(false)
  const noOrders = !!data && data.tiles.orders === 0 && data.tiles.cancelled_lines === 0

  const setCategory = (v: string | null) =>
    patchParams((n) => {
      if (v) n.set('l1', v)
      else n.delete('l1')
      n.delete('l2') // an L2 belongs to its L1
    })
  const showMine = data ? data.source.matched : matched
  const storeName = (id: string) => data?.filters.stores.find((s) => s.shop_id === id)?.name ?? id
  const pctLabel = !pct ? null : presetKey ? t.filters.pctPresets[presetKey as keyof typeof t.filters.pctPresets] : t.filters.chipPct(ratePct(pct.min ?? 0, lang))

  // every filter in one panel, grouped and labelled: a popover on wide screens, a bottom sheet on phones
  const filterPanel = (
    <div className="grid gap-4">
      <Field label={t.filters.fields.pct}>
        <div className="flex flex-wrap gap-1.5">
          {PCT_PRESETS.map((p) => (
            <Chip key={p.key} on={presetKey === p.key} onClick={() => setParam('pct', pctParam(p.filter))}>
              {p.key === 'all' ? t.period.presets.all : t.filters.pctPresets[p.key as keyof typeof t.filters.pctPresets]}
            </Chip>
          ))}
          {exactPct && pct && (
            <Chip on onClick={() => setParam('pct', null)}>
              {t.filters.chipPct(ratePct(pct.min ?? 0, lang))}
            </Chip>
          )}
        </div>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t.filters.fields.store}>
          <FilterSelect value={filters?.shop_id} all={t.filters.allStores} onChange={(v) => setParam('shop_id', v)} options={(data?.filters.stores ?? []).map((s) => ({ value: s.shop_id, label: s.name }))} />
        </Field>
        <Field label={t.filters.fields.category}>
          <FilterSelect value={filters?.l1} all={t.filters.allCategories} onChange={setCategory} options={(data?.filters.l1 ?? []).map((c) => ({ value: c, label: c }))} />
        </Field>
        {filters?.l1 && (
          <Field label={t.filters.fields.subCategory}>
            <FilterSelect value={filters.l2} all={t.filters.allSubCategories} onChange={(v) => setParam('l2', v)} options={(data ? l2Options(data.filters, filters.l1) : []).map((c) => ({ value: c, label: c }))} />
          </Field>
        )}
        <Field label={t.filters.fields.status}>
          <FilterSelect value={filters?.status} all={t.filters.allStatuses} onChange={(v) => setParam('status', v)} options={STATUSES.map((s) => ({ value: s, label: t.filters.status[s] }))} />
        </Field>
        <Field label={t.filters.fields.offer}>
          <FilterSelect value={filters?.offer} all={t.filters.allOffers} onChange={(v) => setParam('offer', v)} options={(data?.filters.offers ?? []).map((o) => ({ value: o, label: o }))} />
        </Field>
        <Field label={t.filters.fields.buyer}>
          <FilterSelect value={filters?.buyer} all={t.filters.allBuyers} onChange={(v) => setParam('buyer', v)} options={[{ value: 'new', label: t.filters.newBuyers }, { value: 'existing', label: t.filters.existingBuyers }]} />
        </Field>
        {showChannels && (
          <Field label={t.filters.fields.channel}>
            <FilterSelect value={channel} all={t.filters.allChannels} onChange={(v) => setParam('channel', v)} options={withOrders.map((c) => ({ value: c.channel, label: t.channels[c.channel] }))} />
          </Field>
        )}
      </div>
      {showMine && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={!!filters?.mine} onChange={() => setParam('mine', filters?.mine ? null : '1')} />
          {t.filters.mine}
        </label>
      )}
    </div>
  )

  // the filters in use, each one removable
  const inUse: { key: string; label: string; clear: () => void }[] = []
  if (pctLabel) inUse.push({ key: 'pct', label: pctLabel, clear: () => setParam('pct', null) })
  if (filters?.shop_id) inUse.push({ key: 'store', label: t.filters.storeChip(storeName(filters.shop_id)), clear: () => setParam('shop_id', null) })
  if (filters?.l1) inUse.push({ key: 'l1', label: filters.l1, clear: () => setCategory(null) })
  if (filters?.l2) inUse.push({ key: 'l2', label: filters.l2, clear: () => setParam('l2', null) })
  if (filters?.status) inUse.push({ key: 'status', label: t.filters.status[filters.status], clear: () => setParam('status', null) })
  if (filters?.offer) inUse.push({ key: 'offer', label: filters.offer, clear: () => setParam('offer', null) })
  if (filters?.buyer) inUse.push({ key: 'buyer', label: filters.buyer === 'new' ? t.filters.newBuyers : t.filters.existingBuyers, clear: () => setParam('buyer', null) })
  if (channel) inUse.push({ key: 'channel', label: t.channels[channel], clear: () => setParam('channel', null) })
  if (filters?.mine) inUse.push({ key: 'mine', label: t.filters.mine, clear: () => setParam('mine', null) })

  const filterButton = (
    <Button variant={filterCount ? 'secondary' : 'outline'} className="h-9" aria-haspopup="dialog" onClick={sm ? undefined : () => setSheetOpen(true)}>
      <SlidersHorizontal /> {t.filters.button}
      {filterCount > 0 && <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground tabular-nums">{filterCount}</span>}
    </Button>
  )

  return (
    <div
      className="relative"
      onDragOver={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node | null) || setDragging(false)}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDragging(false)
        const f = e.dataTransfer.files[0]
        if (f) {
          setFile(f)
          setUploadOpen(true)
        }
      }}
    >
      <PageHeader title={t.title} sub={sub} className="max-w-7xl max-xl:flex-wrap" titleClassName="2xl:min-w-max">
        {/* phones: the controls get their own row under the title; from xl up they sit in the header row */}
        <div className="flex min-w-0 basis-full flex-wrap items-center gap-2 max-xl:order-last xl:contents">
        {source && (
          <div role="group" aria-label={t.view.label} className="inline-flex rounded-xl border p-0.5">
            {([['dash', t.view.dash], ['calendar', t.view.calendar]] as const).map(([v, text]) => (
              <button
                key={v}
                type="button"
                aria-pressed={(v === 'calendar') === calendar}
                onClick={() => setView(v)}
                className={cn('rounded-[10px] px-3 py-1 text-sm text-muted-foreground', (v === 'calendar') === calendar && 'bg-accent font-medium text-foreground')}
              >
                {text}
              </button>
            ))}
          </div>
        )}
        {list.length > 0 || peekName ? (
          <Select value={source ?? ''} onValueChange={setSource}>
            <SelectTrigger className="min-w-0 flex-1 basis-32 xl:w-56 xl:flex-none 2xl:w-72 [&_[data-slot=select-value]]:truncate" aria-label={t.sourceLabel}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {list.filter((s) => s.account_id).map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name} · {t.accountKind}
                </SelectItem>
              ))}
              {hasAccountSource && <SelectItem value="all">{t.allAccounts}</SelectItem>}
              {list.filter((s) => !s.account_id).map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name} · {t.otherSource}
                </SelectItem>
              ))}
              {peekName && <SelectItem value="peek">{t.peekName(peekName)}</SelectItem>}
            </SelectContent>
          </Select>
        ) : null}
        {current && (
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <Button variant="ghost" size="icon" aria-label={t.sourceMenu} title={t.sourceMenu}>
                <MoreVertical />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-48 rounded-md border bg-popover p-1 text-popover-foreground shadow-m1">
                {current.updated && <DropdownMenu.Label className="px-2 py-1.5 text-xs text-muted-foreground">{t.uploadedAt(timeAgo(current.updated, lang))}</DropdownMenu.Label>}
                {[
                  { icon: Pencil, label: t.rename, run: () => (setNewName(current.name), setRenaming(true)) },
                  { icon: Trash2, label: t.delete, run: () => setDeleting(true) },
                ].map((m) => (
                  <DropdownMenu.Item key={m.label} onSelect={m.run} className="flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent">
                    <m.icon className="size-4" /> {m.label}
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
        <Button className="max-2xl:size-9 max-2xl:px-0" aria-label={t.uploadBtn} onClick={() => (setFile(null), setUploadOpen(true))}>
          <Upload /> <span className="max-2xl:hidden">{t.uploadBtn}</span>
        </Button>
        </div>
      </PageHeader>

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-background/70 backdrop-blur-sm">
          <p className="rounded-2xl border-2 border-dashed border-primary bg-card px-8 py-6 text-lg font-medium">{t.dropActive}</p>
        </div>
      )}

      <Page className="grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-4">
        {loadingSources && <p className="text-sm text-muted-foreground">{t.states.loading}</p>}

        {noSources && (
          <Empty icon={<Coins className="size-8" />} title={t.states.emptyTitle}>
            <p className="text-sm text-muted-foreground">{t.states.emptyBody}</p>
            <Button onClick={() => (setFile(null), setUploadOpen(true))}>
              <Upload /> {t.uploadBtn}
            </Button>
            <p className="text-xs text-muted-foreground">{t.dropHint}</p>
          </Empty>
        )}

        {source === 'peek' && <p className="rounded-xl border border-dashed px-4 py-2 text-sm text-muted-foreground">{t.upload.peekNotice}</p>}

        {source && (
          <>
            {/* filters: the period, one Filter button (a popover, a bottom sheet on phones) and the filters in use as chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              {!calendar && (
                <span className="flex items-center gap-2 text-sm">
                  <span className="hidden text-muted-foreground sm:inline">{t.period.label}</span>
                  <PeriodPicker value={period} onChange={setPeriod} lastDay={lastDay} firstDay={firstDay} />
                </span>
              )}
              {sm ? (
                <Popover open={sheetOpen} onOpenChange={setSheetOpen}>
                  <PopoverTrigger asChild>{filterButton}</PopoverTrigger>
                  <PopoverContent align="start" className="w-[30rem] max-w-[calc(100vw-2rem)] p-4">
                    {filterPanel}
                    <div className="mt-4 flex items-center justify-between border-t pt-3">
                      {anyFilter ? <Button variant="ghost" size="sm" onClick={clearAll}>{t.filters.clearAll}</Button> : <span />}
                      <Button size="sm" onClick={() => setSheetOpen(false)}>{t.filters.done}</Button>
                    </div>
                  </PopoverContent>
                </Popover>
              ) : (
                filterButton
              )}
              {inUse.map((a) => (
                <span key={a.key} className="inline-flex max-w-64 items-center gap-1 rounded-full bg-primary/15 py-1 pr-1 pl-3 text-sm">
                  <span className="truncate">{a.label}</span>
                  <button type="button" onClick={a.clear} aria-label={t.filters.remove(a.label)} className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground">
                    <X className="size-3.5" />
                  </button>
                </span>
              ))}
              {inUse.length > 1 && (
                <Button variant="ghost" size="sm" onClick={clearAll}>
                  {t.filters.clearAll}
                </Button>
              )}
              {last && (
                <span className="ml-auto hidden text-xs text-muted-foreground sm:inline">
                  {t.period.dataUntil(fmtDate(csvDate(last), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }, lang))}
                </span>
              )}
            </div>
            <Dialog open={sheetOpen && !sm} onOpenChange={setSheetOpen}>
              <DialogContent
                className="top-auto bottom-0 left-0 max-h-[85dvh] max-w-none translate-x-0 translate-y-0 content-start overflow-x-hidden overflow-y-auto rounded-b-none pb-[max(1.5rem,env(safe-area-inset-bottom))]"
                aria-describedby={undefined}
              >
                <DialogTitle>{t.filters.sheetTitle}</DialogTitle>
                <div className="min-w-0">{filterPanel}</div>
                <DialogFooter className="flex-row justify-between">
                  {anyFilter ? <Button variant="ghost" onClick={clearAll}>{t.filters.clearAll}</Button> : <span />}
                  <Button onClick={() => setSheetOpen(false)}>{t.filters.done}</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {summary.isError && !(err instanceof ApiError && err.code === 'commission_peek_gone') && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-bad/40 px-4 py-3 text-sm">
                <span>{t.states.error}{err instanceof Error && err.message ? `: ${err.message}` : ''}</span>
                <Button size="sm" variant="outline" onClick={() => summary.refetch()}>
                  {t.states.retry}
                </Button>
              </div>
            )}
            {!data && summary.isLoading && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> {t.states.loading}
              </p>
            )}

            {data && (
              <div className={cn('grid gap-4 transition-opacity', summary.isFetching && summary.isPlaceholderData && 'opacity-60')}>
                {calendar ? (
                  <Calendar month={month} points={monthDays(data, month)} onMonth={(m) => setParam('month', `${m.year}-${String(m.month + 1).padStart(2, '0')}`)} onDay={pickDay} />
                ) : (
                  <>
                    <Tiles summary={data} singleDay={singleDay} />
                    {noOrders && <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">{anyFilter ? t.states.emptyFilter : t.states.emptyRange}</p>}

                    <ChartsSection
                      summary={data}
                      pct={pct}
                      channel={channel}
                      l1={filters?.l1}
                      pickedStore={sp.get('store') || undefined}
                      storePanel={<StorePanel summary={data} picked={sp.get('store') || undefined} filterStore={filters?.shop_id} onFilter={(id) => setParam('shop_id', id)} />}
                      onPct={(p) => setParam('pct', pct && pct.min === p && pct.max === p ? null : pctParam({ min: p, max: p }))}
                      onChannel={(c) => setParam('channel', channel === c ? null : c)}
                      onStore={(id) => setParam('store', sp.get('store') === id ? null : id)}
                    />
                    {data.series.unit === 'day' && data.series.points.length >= 2 && <DailyTable points={data.series.points} />}
                    <CommissionTables summary={data} />
                  </>
                )}
              </div>
            )}
          </>
        )}
      </Page>

      <UploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        file={file}
        onFile={setFile}
        sources={list}
        defaultAccount={active === 'all' || active === 'none' ? '' : active}
        onDone={onUploaded}
      />

      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t.rename}</DialogTitle>
            <DialogDescription>{t.renamePrompt}</DialogDescription>
          </DialogHeader>
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} aria-label={t.renamePrompt} onKeyDown={(e) => e.key === 'Enter' && newName.trim() && rename.mutate()} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenaming(false)}>
              {t.cancel}
            </Button>
            <Button disabled={!newName.trim() || newName.trim() === current?.name || rename.isPending} onClick={() => rename.mutate()}>
              {t.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t.deleteTitle(current?.name ?? '')}</DialogTitle>
            <DialogDescription>{t.deleteBody(current?.lines ?? 0)}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(false)}>
              {t.cancel}
            </Button>
            <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {t.deleteConfirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

function Chip({ on, disabled, onClick, children }: { on?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={!!on}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'rounded-full border px-3 py-1 text-sm text-muted-foreground transition-colors hover:bg-foreground/8 disabled:pointer-events-none disabled:opacity-40',
        on && 'border-transparent bg-secondary font-medium text-secondary-foreground hover:bg-secondary',
      )}
    >
      {children}
    </button>
  )
}

function FilterSelect({ value, all, options, onChange }: { value?: string; all: string; options: { value: string; label: string }[]; onChange: (v: string | null) => void }) {
  return (
    <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? null : v)}>
      <SelectTrigger className="h-9 w-full min-w-0 [&_[data-slot=select-value]]:truncate" aria-label={all}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{all}</SelectItem>
        {value && !options.some((o) => o.value === value) && <SelectItem value={value}>{value}</SelectItem>}
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
