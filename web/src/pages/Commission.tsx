import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Coins, Loader2, MoreVertical, Pencil, Trash2, Upload, X } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { ChartsSection } from '@/components/commission/ChartsSection'
import { CommissionTables } from '@/components/commission/CommissionTables'
import { StorePanel } from '@/components/commission/StorePanel'
import { csvDate, Tiles } from '@/components/commission/Tiles'
import { UploadDialog } from '@/components/commission/UploadDialog'
import { Empty, Page, PageHeader } from '@/components/common'
import { DateRangePicker, useRangeChoice } from '@/components/DateRangePicker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useActiveAccount } from '@/lib/activeAccount'
import { api, ApiError } from '@/lib/api'
import {
  l2Options,
  PCT_PRESETS,
  STATUSES,
  summaryUrl,
  type Channel,
  type CommissionFilters,
  type CommissionSource,
  type CommissionSummary,
  type UploadResult,
} from '@/lib/commission'
import { listRange, LIST_PRESETS } from '@/lib/dateRange'
import { fmtDate, timeAgo, useLang, useT } from '@/lib/i18n'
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

export default function Commission() {
  const t = useT().commission
  const lang = useLang()
  const qc = useQueryClient()
  const [sp, setSp] = useSearchParams()
  const [active] = useActiveAccount()
  const [rangeChoice, setRangeChoice] = useRangeChoice('commission-range', { fallback: { preset: 'all' }, presets: LIST_PRESETS })
  const range = listRange(rangeChoice, Date.now() / 1000)

  const sources = useQuery({ queryKey: ['commission', 'sources'], queryFn: () => api.get<CommissionSource[]>('/api/commission/sources') })
  const list = sources.data ?? []
  const [peekName, setPeekName] = useState<string | null>(readPeek)
  const hasAccountSource = list.some((s) => s.account_id)

  // the source: the URL's if it exists, else the sidebar account's, else the first one
  const urlSource = sp.get('source')
  const known = (id: string | null) => !!id && (list.some((s) => s.id === id) || (id === 'all' && hasAccountSource) || (id === 'peek' && !!peekName))
  const fallback = (list.find((s) => s.account_id && s.account_id === active) ?? list[0])?.id ?? (peekName ? 'peek' : null)
  const source = known(urlSource) ? urlSource! : fallback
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

  const pctText = sp.get('pct')
  const pct = useMemo((): [number, number] | undefined => {
    const m = /^(\d+)-(\d+)$/.exec(pctText ?? '')
    return m ? [Number(m[1]), Number(m[2])] : undefined
  }, [pctText])
  const matched = matchedFor(source)
  const buyer = sp.get('buyer') === 'new' || sp.get('buyer') === 'existing' ? (sp.get('buyer') as 'new' | 'existing') : undefined
  const channel = CHANNELS.find((c) => c === sp.get('channel'))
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
  const current = list.find((s) => s.id === source)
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
  const sourceName = source === 'peek' ? t.peekName(peekName ?? '') : source === 'all' ? t.allAccounts : current?.name ?? ''
  const last = data?.source.last ?? current?.last ?? null
  const first = data?.source.first ?? current?.first ?? null
  const dayText = (v: string | null) => (v ? fmtDate(csvDate(v), { day: 'numeric', month: 'short', year: 'numeric' }, lang) : '–')
  const firstText = dayText(first)
  const lastText = dayText(last)
  const sub = !source || !sourceName
    ? undefined
    : source === 'peek'
      ? t.upload.peekNotice
      : current?.updated
        ? t.sub(sourceName, firstText, lastText, timeAgo(current.updated, lang))
        : t.subNoUpdate(sourceName, firstText, lastText)

  const loadingSources = sources.isLoading
  const noSources = !loadingSources && !list.length && !peekName
  const singleDay = !!range && range.to - range.from <= 86400

  // ---- filter chips
  const clearAll = () => patchParams((n) => ['shop_id', 'l1', 'l2', 'status', 'offer', 'buyer', 'channel', 'pct', 'mine', 'store'].forEach((k) => n.delete(k)))
  const storeName = data?.filters.stores.find((s) => s.shop_id === filters?.shop_id)?.name ?? filters?.shop_id
  const activeChips: { key: string; label: string; clear: () => void }[] = []
  if (filters?.shop_id) activeChips.push({ key: 'shop_id', label: t.filters.chipStore(storeName ?? ''), clear: () => setParam('shop_id', null) })
  if (filters?.l1) activeChips.push({ key: 'l1', label: t.filters.chipCategory(filters.l1), clear: () => patchParams((n) => (n.delete('l1'), n.delete('l2'))) })
  if (filters?.l2) activeChips.push({ key: 'l2', label: t.filters.chipSubCategory(filters.l2), clear: () => setParam('l2', null) })
  if (filters?.status) activeChips.push({ key: 'status', label: t.filters.chipStatus(t.filters.status[filters.status]), clear: () => setParam('status', null) })
  if (filters?.offer) activeChips.push({ key: 'offer', label: t.filters.chipOffer(filters.offer), clear: () => setParam('offer', null) })
  if (filters?.buyer) activeChips.push({ key: 'buyer', label: t.buyers[filters.buyer], clear: () => setParam('buyer', null) })
  if (filters?.channel) activeChips.push({ key: 'channel', label: t.filters.chipChannel(t.channels[filters.channel]), clear: () => setParam('channel', null) })
  if (filters?.pct) activeChips.push({ key: 'pct', label: t.filters.chipPct(filters.pct[0], filters.pct[1]), clear: () => setParam('pct', null) })
  if (filters?.mine) activeChips.push({ key: 'mine', label: t.filters.mine, clear: () => setParam('mine', null) })

  const presetOn = (r: [number, number] | null) => (r ? !!pct && pct[0] === r[0] && pct[1] === r[1] : !pct)
  const exactPct = !!pct && !PCT_PRESETS.some((p) => presetOn(p.range))
  const noOrders = !!data && data.tiles.orders === 0 && data.tiles.cancelled_lines === 0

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
      <PageHeader title={t.title} sub={sub} className="max-w-7xl">
        {list.length > 0 || peekName ? (
          <Select value={source ?? ''} onValueChange={setSource}>
            <SelectTrigger className="w-44 sm:w-72" aria-label={t.sourceLabel}>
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
        <Button onClick={() => (setFile(null), setUploadOpen(true))}>
          <Upload /> {t.uploadBtn}
        </Button>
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
            {/* filters */}
            <div className="grid gap-2">
              <FilterRow label={t.filters.date}>
                <DateRangePicker value={rangeChoice} onChange={setRangeChoice} presets={LIST_PRESETS} />
              </FilterRow>
              <FilterRow label={t.filters.channel}>
                <Chip on={!channel} onClick={() => setParam('channel', null)}>
                  {t.filters.all}
                </Chip>
                {(data?.channels ?? []).map((c) => (
                  <Chip key={c.channel} on={channel === c.channel} disabled={c.orders === 0 && channel !== c.channel} onClick={() => setParam('channel', channel === c.channel ? null : c.channel)}>
                    {t.channels[c.channel]} <span className="tabular-nums opacity-70">{c.orders}</span>
                  </Chip>
                ))}
              </FilterRow>
              <FilterRow label={t.filters.pct}>
                {PCT_PRESETS.map((p) => (
                  <Chip key={p.key} on={presetOn(p.range)} onClick={() => setParam('pct', p.range ? `${p.range[0]}-${p.range[1]}` : null)}>
                    {t.filters.pctPresets[p.key as keyof typeof t.filters.pctPresets]}
                  </Chip>
                ))}
                {exactPct && pct && (
                  <Chip on onClick={() => setParam('pct', null)}>
                    {t.filters.chipPct(pct[0], pct[1])}
                  </Chip>
                )}
              </FilterRow>
              <FilterRow label={t.filters.filter}>
                <FilterSelect value={filters?.shop_id} all={t.filters.allStores} onChange={(v) => setParam('shop_id', v)} options={(data?.filters.stores ?? []).map((s) => ({ value: s.shop_id, label: s.name }))} />
                <FilterSelect value={filters?.l1} all={t.filters.allCategories} onChange={(v) => patchParams((n) => {
                  if (v) n.set('l1', v)
                  else n.delete('l1')
                  n.delete('l2') // an L2 belongs to its L1
                })} options={(data?.filters.l1 ?? []).map((c) => ({ value: c, label: c }))} />
                {filters?.l1 && <FilterSelect value={filters.l2} all={t.filters.allSubCategories} onChange={(v) => setParam('l2', v)} options={(data ? l2Options(data.filters, filters.l1) : []).map((c) => ({ value: c, label: c }))} />}
                <FilterSelect value={filters?.status} all={t.filters.allStatuses} onChange={(v) => setParam('status', v)} options={STATUSES.map((s) => ({ value: s, label: t.filters.status[s] }))} />
                <FilterSelect value={filters?.offer} all={t.filters.allOffers} onChange={(v) => setParam('offer', v)} options={(data?.filters.offers ?? []).map((o) => ({ value: o, label: o }))} />
                <FilterSelect
                  value={filters?.buyer}
                  all={t.filters.allBuyers}
                  onChange={(v) => setParam('buyer', v)}
                  options={[{ value: 'new', label: t.filters.newBuyers }, { value: 'existing', label: t.filters.existingBuyers }]}
                />
                {(data ? data.source.matched : matched) && (
                  <Chip on={!!filters?.mine} onClick={() => setParam('mine', filters?.mine ? null : '1')}>
                    {t.filters.mine}
                  </Chip>
                )}
              </FilterRow>
              {activeChips.length > 0 && (
                <FilterRow label={t.filters.active}>
                  {activeChips.map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      onClick={c.clear}
                      aria-label={t.filters.remove(c.label)}
                      className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-sm text-secondary-foreground hover:bg-secondary/80"
                    >
                      {c.label} <X className="size-3.5" />
                    </button>
                  ))}
                  {activeChips.length >= 2 && (
                    <Button variant="ghost" size="sm" onClick={clearAll}>
                      {t.filters.clearAll}
                    </Button>
                  )}
                </FilterRow>
              )}
            </div>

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
                <Tiles summary={data} singleDay={singleDay} />
                {noOrders && <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">{activeChips.length ? t.states.emptyFilter : t.states.emptyRange}</p>}

                <ChartsSection
                  summary={data}
                  pct={pct}
                  channel={channel}
                  l1={filters?.l1}
                  pickedStore={sp.get('store') || undefined}
                  storePanel={<StorePanel summary={data} picked={sp.get('store') || undefined} filterStore={filters?.shop_id} onFilter={(id) => setParam('shop_id', id)} />}
                  onPct={(p) => setParam('pct', pct && pct[0] === p && pct[1] === p ? null : `${p}-${p}`)}
                  onChannel={(c) => setParam('channel', channel === c ? null : c)}
                  onStore={(id) => setParam('store', sp.get('store') === id ? null : id)}
                />
                <CommissionTables summary={data} />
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

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <span className="w-20 shrink-0 text-[11px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</div>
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
      <SelectTrigger className="h-9 w-44" aria-label={all}>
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
