import { ArrowDown, ArrowUp, ExternalLink, Megaphone, Minus, Target } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { SelectAll } from '@/components/SelectAll'
import { SortHead } from '@/components/SortHead'
import { Thumb } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { ResearchLink } from '@/lib/api'
import { fmtNumber, timeAgo, useLang, useT } from '@/lib/i18n'
import { linkName } from '@/lib/links'
import { commissionRp, isStale, potential, SORT_KEYS, trend, type ResearchSort, type SortKey } from '@/lib/research'
import { cn } from '@/lib/utils'
import { PctBadge } from '@/components/PctBadge'

// Rupiah and counts group with dots in both languages, as on the Products page.
const count = (n: number) => fmtNumber(n, undefined, 'id')
const rp = (n: number) => `Rp${count(n)}`

type Props = {
  rows: ResearchLink[]
  sort: ResearchSort
  onSort: (s: ResearchSort) => void
  picked: ReadonlySet<string>
  onPick: (ids: string[], on: boolean) => void
  now: number
}

const NUM_COLS: SortKey[] = ['sold_month', 'trend', 'potential', 'commission', 'commission_pct', 'revenue_month', 'price', 'creators', 'rating', 'videos', 'last_post', 'stats_at']

/** A link's numbers, formatted once for the table and the cards. */
function useCells(l: ResearchLink, now: number) {
  const t = useT().research
  const lang = useLang()
  const s = l.stats ?? {}
  const stale = isStale(l, now)
  const dash = <span className="text-muted-foreground/60">–</span>
  const or = (v: number | null | undefined, f: (n: number) => ReactNode) => (v == null ? dash : f(v))
  const tr = trend(l)
  const pot = potential(l)
  const cells: Record<SortKey, ReactNode> = {
    sold_month: or(s.sold_month, count),
    trend: !tr ? dash : (
      <span className={cn('inline-flex items-center gap-0.5 whitespace-nowrap', tr.delta > 0 ? 'text-ok' : tr.delta < 0 ? 'text-bad' : 'text-muted-foreground')}>
        {tr.delta > 0 ? <ArrowUp className="size-3.5" /> : tr.delta < 0 ? <ArrowDown className="size-3.5" /> : <Minus className="size-3.5" />}
        {count(Math.abs(tr.delta))}
        {tr.pct !== null && <span className="text-xs opacity-80">({fmtNumber(Math.abs(tr.pct), { maximumFractionDigits: 1 }, lang)}%)</span>}
      </span>
    ),
    potential: pot === null ? dash : <span className="font-medium" title={rp(pot)}>Rp{fmtNumber(pot, { notation: 'compact', maximumFractionDigits: 1 }, lang)}</span>,
    commission: s.no_offer ? <span className="text-xs text-muted-foreground">{t.noOffer}</span> : or(commissionRp(l), (n) => <span className="text-ok">{rp(n)}</span>),
    commission_pct: s.no_offer ? dash : or(s.commission_pct, (n) => <PctBadge value={n} />),
    revenue_month: or(s.revenue_month, (n) => `Rp${fmtNumber(n, { notation: 'compact', maximumFractionDigits: 1 }, lang)}`),
    price: or(s.price, rp),
    creators: or(s.creators, count),
    rating: or(s.rating, (n) => fmtNumber(n, { maximumFractionDigits: 1 }, lang)),
    videos: l.videos ? count(l.videos) : <span className="text-muted-foreground">0</span>,
    last_post: l.last_post ? timeAgo(l.last_post) : <span className="text-muted-foreground">{t.never}</span>,
    stats_at: l.stats_at == null ? dash : <span className={cn(stale && 'text-warn')}>{timeAgo(l.stats_at)}</span>,
  }
  return { cells, stale }
}

/** Photo, listing title (opens the product), product · shop, and the marks. */
function LinkCell({ l }: { l: ResearchLink }) {
  const t = useT()
  const r = t.research
  const title = linkName(l, t)
  const sub = [l.product_name !== title ? l.product_name : '', l.platform === 'shopee' ? l.seller : ''].filter(Boolean).join(' · ')
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Thumb src={l.image} className="size-11 shrink-0 rounded-lg" />
      <div className="grid min-w-0 gap-0.5">
        <Link to={`/products/${l.product_id}`} className="truncate font-medium hover:underline" title={r.openProduct}>
          {title}
        </Link>
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {l.platform === 'tiktok' && <span className="font-medium text-foreground/80">TikTok</span>}
          {sub && <span className="truncate">{sub}</span>}
          {!l.active && <span className="text-warn">{r.inactive}</span>}
          {l.stats?.is_ad && <span className="inline-flex items-center gap-0.5 text-primary"><Megaphone className="size-3" />{r.ad}</span>}
          {l.task && <span className="inline-flex items-center gap-0.5 font-medium text-primary"><Target className="size-3" />{r.taskOn(l.task.progress, l.task.target)}</span>}
        </span>
      </div>
    </div>
  )
}

function ShopButton({ l }: { l: ResearchLink }) {
  const r = useT().research
  return (
    <Button variant="ghost" size="icon" className="max-md:size-11" asChild>
      <a href={l.url} target="_blank" rel="noreferrer" title={r.openShop} aria-label={r.openShop} onClick={(e) => e.stopPropagation()}>
        <ExternalLink />
      </a>
    </Button>
  )
}

/** Desktop: one sortable row per link. */
export function ResearchTable({ rows, sort, onSort, picked, onPick, now }: Props) {
  const r = useT().research
  const flip = (by: SortKey) => onSort(sort.by === by ? { by, dir: sort.dir === 'desc' ? 'asc' : 'desc' } : { by, dir: 'desc' })
  const tips: Partial<Record<SortKey, string>> = { potential: r.tip.potential, trend: r.tip.trend, commission: r.tip.commission, creators: r.tip.creators, stats_at: r.tip.stats_at }
  return (
    <div className="overflow-x-auto overscroll-x-contain rounded-xl border">
      <table className="w-full min-w-[1400px] border-collapse text-sm">
        <thead>
          <tr className="border-b bg-surface-high text-xs text-muted-foreground">
            <th className="w-10 pl-3">
              <SelectAll names={rows.filter((l) => l.active).map((l) => l.id)} picked={picked} onChange={onPick} label={null} aria={r.pickAll} />
            </th>
            <th scope="col" className="w-[300px] min-w-[300px] px-2 text-left font-medium">{r.col.link}</th>
            {NUM_COLS.map((k) => (
              <SortHead key={k} k={k} sort={{ key: sort.by, dir: sort.dir }} onSort={flip} label={r.col[k]} tip={tips[k]} numeric={k !== 'last_post' && k !== 'stats_at'} />
            ))}
            <th className="w-12" aria-hidden />
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => <Row key={l.id} l={l} picked={picked.has(l.id)} onPick={onPick} now={now} />)}
        </tbody>
      </table>
    </div>
  )
}

function Row({ l, picked, onPick, now }: { l: ResearchLink; picked: boolean; onPick: Props['onPick']; now: number }) {
  const r = useT().research
  const { cells, stale } = useCells(l, now)
  return (
    <tr className={cn('border-b last:border-b-0 hover:bg-foreground/[0.04]', picked && 'bg-secondary/40', !l.active && 'opacity-60')}>
      <td className="pl-3">
        <input type="checkbox" className="size-4 accent-primary" checked={picked && l.active} disabled={!l.active} onChange={() => onPick([l.id], !picked)} aria-label={r.pick(linkName(l))} />
      </td>
      <td className="w-[300px] max-w-[300px] min-w-[300px] px-2 py-2"><LinkCell l={l} /></td>
      {NUM_COLS.map((k) => (
        <td
          key={k}
          className={cn('px-2 py-2 whitespace-nowrap tabular-nums', k === 'last_post' || k === 'stats_at' ? 'text-left text-xs text-muted-foreground' : 'text-right', stale && k !== 'stats_at' && k !== 'videos' && k !== 'last_post' && 'opacity-50')}
          title={stale && k !== 'stats_at' ? r.stale(Math.floor((now - (l.stats_at ?? now)) / 86400)) : undefined}
        >
          {cells[k]}
        </td>
      ))}
      <td className="pr-2"><ShopButton l={l} /></td>
    </tr>
  )
}

/** Phone: a card per link with the main numbers, and a sort picker above. */
export function ResearchCards({ rows, sort, onSort, picked, onPick, now }: Props) {
  const r = useT().research
  return (
    <div className="grid gap-2.5">
      <div className="flex items-center gap-2">
        <SelectAll names={rows.filter((l) => l.active).map((l) => l.id)} picked={picked} onChange={onPick} label={<span className="text-sm">{r.pickAll}</span>} />
        <div className="ml-auto flex min-w-0 items-center gap-1.5">
          <Select value={sort.by} onValueChange={(by) => onSort({ by: by as SortKey, dir: sort.dir })}>
            <SelectTrigger className="w-40 data-[size=default]:h-11" aria-label={r.sortBy}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORT_KEYS.map((k) => <SelectItem key={k} value={k}>{r.col[k]}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon" className="size-11" title={sort.dir === 'desc' ? r.desc : r.asc} aria-label={sort.dir === 'desc' ? r.desc : r.asc} onClick={() => onSort({ ...sort, dir: sort.dir === 'desc' ? 'asc' : 'desc' })}>
            {sort.dir === 'desc' ? <ArrowDown /> : <ArrowUp />}
          </Button>
        </div>
      </div>
      {rows.map((l) => <Card key={l.id} l={l} picked={picked.has(l.id)} onPick={onPick} now={now} />)}
    </div>
  )
}

function Card({ l, picked, onPick, now }: { l: ResearchLink; picked: boolean; onPick: Props['onPick']; now: number }) {
  const r = useT().research
  const { cells, stale } = useCells(l, now)
  const facts: SortKey[] = ['sold_month', 'trend', 'potential', 'commission', 'commission_pct', 'creators', 'price', 'rating', 'videos']
  return (
    <div className={cn('grid gap-2 rounded-xl border bg-card p-3', picked && 'border-primary bg-secondary/30', !l.active && 'opacity-70')}>
      <div className="flex items-start gap-2">
        <label className="-m-2 flex size-11 shrink-0 items-center justify-center">
          <input type="checkbox" className="size-5 accent-primary" checked={picked && l.active} disabled={!l.active} onChange={() => onPick([l.id], !picked)} aria-label={r.pick(linkName(l))} />
        </label>
        <div className="min-w-0 flex-1"><LinkCell l={l} /></div>
        <ShopButton l={l} />
      </div>
      {l.stats ? (
        <dl className={cn('grid grid-cols-3 gap-x-2 gap-y-1.5 text-sm', stale && 'opacity-60')}>
          {facts.map((k) => (
            <div key={k} className="grid min-w-0">
              <dt className="truncate text-[11px] text-muted-foreground">{r.col[k]}</dt>
              <dd className="truncate tabular-nums">{cells[k]}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-xs text-muted-foreground">{r.noNumbers} · {r.videosN(l.videos)}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {r.col.last_post}: {cells.last_post}
        {l.stats_at != null && <> · <span className={cn(stale && 'text-warn')}>{r.readAgo(timeAgo(l.stats_at))}</span></>}
      </p>
    </div>
  )
}
