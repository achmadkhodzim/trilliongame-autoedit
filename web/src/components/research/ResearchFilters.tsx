import { RotateCcw, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { SearchBox } from '@/components/SearchBox'
import { Segmented } from '@/components/Segmented'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useT } from '@/lib/i18n'
import { activeCount, parseNum, STALE_DAYS, type NumberKey, type Platform, type ResearchFilter } from '@/lib/research'
import { useIsMd } from '@/lib/useIsMd'
import { cn } from '@/lib/utils'

/** The criteria: search, shop, the number ranges and the two switches. On phones the number
 *  part folds behind a "Filters (n)" button. */
export function ResearchFilters({ filter, onChange, onUntapped, onReset }: {
  filter: ResearchFilter
  onChange: (f: ResearchFilter) => void
  onUntapped: () => void
  onReset: () => void
}) {
  const t = useT().research
  const md = useIsMd()
  const [open, setOpen] = useState(false)
  const set = (patch: Partial<ResearchFilter>) => onChange({ ...filter, ...patch })
  const n = activeCount(filter)
  const c = t.crit
  return (
    <div className="grid gap-3 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={filter.q} onChange={(q) => set({ q })} placeholder={t.search} className="min-w-0 flex-1 basis-60" />
        <Button variant="outline" className="max-md:h-11" title={t.untappedTip} onClick={onUntapped}>
          <Sparkles /> {t.untapped}
        </Button>
        {!md && (
          <Button variant={n ? 'secondary' : 'outline'} className="h-11" aria-expanded={open} onClick={() => setOpen(!open)}>
            <SlidersHorizontal /> {n ? t.filtersCount(n) : t.filters}
          </Button>
        )}
        <Button variant="ghost" className="max-md:h-11" onClick={onReset}>
          <RotateCcw /> {t.reset}
        </Button>
      </div>
      {(md || open) && (
        <>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 sm:grid-cols-3 lg:grid-cols-9">
            <Num label={c.soldMin} hint={t.min} k="soldMin" filter={filter} set={set} />
            <Num label={c.creatorsMax} hint={t.max} k="creatorsMax" filter={filter} set={set} />
            <Range label={c.videos} lo="videosMin" hi="videosMax" filter={filter} set={set} />
            <Num label={c.pctMin} hint={t.min} k="pctMin" filter={filter} set={set} decimal />
            <Num label={c.commissionMin} hint={t.min} k="commissionMin" filter={filter} set={set} />
            <Range label={c.price} lo="priceMin" hi="priceMax" filter={filter} set={set} />
            <Num label={c.ratingMin} hint={t.min} k="ratingMin" filter={filter} set={set} decimal />
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Segmented<Platform>
              label={t.platform}
              value={filter.platform}
              onChange={(platform) => set({ platform })}
              options={(['all', 'shopee', 'tiktok'] as const).map((v) => ({ value: v, label: t.platforms[v] }))}
              className="max-w-72"
            />
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm md:min-h-0">
              <Switch checked={filter.activeOnly} onCheckedChange={(activeOnly) => set({ activeOnly })} />
              {t.activeOnly}
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm md:min-h-0">
              <Switch checked={filter.freshOnly} onCheckedChange={(freshOnly) => set({ freshOnly })} />
              {t.freshOnly(STALE_DAYS)}
            </label>
          </div>
        </>
      )}
    </div>
  )
}

type Setter = (patch: Partial<ResearchFilter>) => void

function Num({ label, hint, k, filter, set, decimal = false }: { label: string; hint: string; k: NumberKey; filter: ResearchFilter; set: Setter; decimal?: boolean }) {
  return (
    <div className="grid min-w-0 gap-1">
      <span className="truncate text-xs font-medium text-muted-foreground">{label}</span>
      <NumBox value={filter[k]} onChange={(v) => set({ [k]: v })} placeholder={hint} label={`${label} ${hint}`} decimal={decimal} />
    </div>
  )
}

function Range({ label, lo, hi, filter, set }: { label: string; lo: NumberKey; hi: NumberKey; filter: ResearchFilter; set: Setter }) {
  const t = useT().research
  return (
    <div className="col-span-2 grid min-w-0 gap-1 sm:col-span-1 lg:col-span-2">
      <span className="truncate text-xs font-medium text-muted-foreground">{label}</span>
      <div className="flex items-center gap-1">
        <NumBox value={filter[lo]} onChange={(v) => set({ [lo]: v })} placeholder={t.min} label={`${label} ${t.min}`} />
        <span className="text-muted-foreground">–</span>
        <NumBox value={filter[hi]} onChange={(v) => set({ [hi]: v })} placeholder={t.max} label={`${label} ${t.max}`} />
      </div>
    </div>
  )
}

/** A number box that keeps what is typed ("2.0" while typing 2.05) and reports the number. */
function NumBox({ value, onChange, placeholder, label, decimal = false }: { value: number | null; onChange: (v: number | null) => void; placeholder: string; label: string; decimal?: boolean }) {
  const [text, setText] = useState(value === null ? '' : String(value))
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    // follow outside changes (reset, Untapped) but not the number this box just reported
    setSeen(value)
    if (parseNum(text, decimal) !== value) setText(value === null ? '' : String(value))
  }
  return (
    <Input
      inputMode={decimal ? 'decimal' : 'numeric'}
      value={text}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => {
        setText(e.target.value)
        onChange(parseNum(e.target.value, decimal))
      }}
      className={cn('h-11 min-w-0 tabular-nums md:h-9', value !== null && 'border-primary')}
    />
  )
}
