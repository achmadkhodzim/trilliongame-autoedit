import { ChevronDown } from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { jobThumbUrl, Thumb } from '@/components/common'
import { SortHead } from '@/components/SortHead'
import { PLATFORM_NAMES } from '@/lib/api'
import type { DayVideo, ProductDay } from '@/lib/daybook'
import { useT } from '@/lib/i18n'
import type { SortDir } from '@/lib/productTable'
import { cn } from '@/lib/utils'

type Key = '' | 'edited' | 'shopee' | 'tiktok' | 'to_post_now' | 'to_post_then'

// Number headers wrap and stay narrow so the product name keeps the room.
const NUM_HEAD = 'w-24 align-bottom [&_button]:h-auto [&_button]:min-h-10 [&_button]:whitespace-normal [&_button]:py-1 [&_button]:text-right'

const PILL = {
  shopee: { on: 'bg-shopee border-shopee text-on-shopee', off: 'border-shopee text-shopee' },
  tiktok: { on: 'bg-tiktok border-tiktok text-on-tiktok', off: 'border-tiktok text-tiktok' },
}

const rowKey = (r: ProductDay) => r.product_id ?? ''

function ProductCell({ r }: { r: ProductDay }) {
  const t = useT().dashboard
  if (!r.product_id) return <span className="text-sm text-muted-foreground">{t.noProductRow}</span>
  return (
    <span className="flex min-w-0 items-center gap-2">
      <img
        src={`/api/products/${r.product_id}/photo`}
        alt=""
        className="size-8 shrink-0 rounded object-cover"
        onError={(e) => { e.currentTarget.style.display = 'none' }}
      />
      <Link to={`/products/${encodeURIComponent(r.product_id)}`} className="flex min-h-11 min-w-0 items-center text-sm font-medium hover:underline md:min-h-0">
        <span className="min-w-0 truncate">{r.product_name ?? r.product_id}</span>
      </Link>
    </span>
  )
}

function Videos({ videos }: { videos: DayVideo[] }) {
  const t = useT()
  return (
    <ul className="flex flex-wrap gap-3">
      {videos.map((v) => (
        <li key={v.id}>
          <Link to={`/jobs/${v.id}`} className="grid w-20 gap-1">
            <Thumb src={jobThumbUrl(v)} className="aspect-[9/16] w-20 rounded-md border" />
            <span className="truncate font-mono text-xs">{v.video_id ?? v.id}</span>
            <span className="flex gap-1">
              {(['shopee', 'tiktok'] as const).map((p) => {
                const posted = v.upload_state === p || v.upload_state === 'both'
                const name = PLATFORM_NAMES[p]
                return (
                  <span key={p} className={cn('size-3.5 rounded-full border', posted ? PILL[p].on : PILL[p].off)} title={posted ? t.stages.posted(name) : t.stages.notPosted(name)}>
                    <span className="sr-only">{posted ? t.stages.posted(name) : t.stages.notPosted(name)}</span>
                  </span>
                )
              })}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Per product on the chosen day: the numbers, and a row opens to its videos. */
export function ProductDayTable({ rows, past }: { rows: ProductDay[]; past: boolean }) {
  const t = useT().dashboard
  const [sort, setSort] = useState<{ key: Key; dir: SortDir }>({ key: '', dir: 'desc' })
  const [open, setOpen] = useState<string | null>(null)
  const onSort = (k: Key) => setSort((s) => (s.key === k ? { key: k, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: k, dir: 'desc' }))
  const sorted = useMemo(() => {
    const k = sort.key
    if (!k) return rows
    const sign = sort.dir === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => sign * ((a[k] ?? 0) - (b[k] ?? 0)))
  }, [rows, sort])
  const toggle = (r: ProductDay) => setOpen((o) => (o === rowKey(r) ? null : rowKey(r)))
  const nums = (r: ProductDay): [string, string, number | null][] => [
    [t.col.edited, 'edited', r.edited],
    [t.col.shopee, 'shopee', r.shopee],
    [t.col.tiktok, 'tiktok', r.tiktok],
    [t.col.toPost, 'to_post_now', r.to_post_now],
    ...(past ? ([[t.col.toPostThen, 'to_post_then', r.to_post_then]] as [string, string, number | null][]) : []),
  ]

  return (
    <section className="grid min-w-0 gap-2">
      <h2 className="text-sm font-semibold">{t.byProduct}</h2>
      {!rows.length ? (
        <p className="rounded-xl border px-4 py-3 text-sm text-muted-foreground">{t.noActivity}</p>
      ) : (
        <>
          <table className="hidden w-full text-sm lg:table">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-2 text-left align-bottom font-medium">{t.col.product}</th>
                <SortHead k="edited" sort={sort} onSort={onSort} label={t.col.edited} numeric className={NUM_HEAD} />
                <SortHead k="shopee" sort={sort} onSort={onSort} label={t.col.shopee} numeric className={NUM_HEAD} />
                <SortHead k="tiktok" sort={sort} onSort={onSort} label={t.col.tiktok} numeric className={NUM_HEAD} />
                <SortHead k="to_post_now" sort={sort} onSort={onSort} label={t.col.toPost} numeric className={NUM_HEAD} />
                {past && <SortHead k="to_post_then" sort={sort} onSort={onSort} label={t.col.toPostThen} numeric className={NUM_HEAD} />}
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => {
                const isOpen = open === rowKey(r)
                return (
                  <Fragment key={rowKey(r)}>
                    <tr className="cursor-pointer border-b hover:bg-accent/40" onClick={() => toggle(r)}>
                      <td className="w-full max-w-0 px-2 py-1.5"><ProductCell r={r} /></td>
                      {nums(r).map(([label, , n]) => (
                        <td key={label} className="px-2 py-1.5 text-right tabular-nums">{n ?? '–'}</td>
                      ))}
                      <td className="px-1 text-right">
                        <button type="button" aria-expanded={isOpen} aria-label={r.product_name ?? t.noProductRow} onClick={(e) => { e.stopPropagation(); toggle(r) }} className="inline-flex size-9 items-center justify-center rounded-md hover:bg-accent">
                          <ChevronDown className={cn('size-4 transition-transform', isOpen && 'rotate-180')} />
                        </button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b bg-muted/30">
                        <td colSpan={past ? 7 : 6} className="p-3"><Videos videos={r.videos} /></td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>

          <ul className="grid gap-2 lg:hidden">
            {sorted.map((r) => {
              const isOpen = open === rowKey(r)
              return (
                <li key={rowKey(r)} className="rounded-xl border bg-card">
                  <div className="flex items-center gap-1 pl-3">
                    <div className="min-w-0 flex-1"><ProductCell r={r} /></div>
                    <button type="button" aria-expanded={isOpen} aria-label={r.product_name ?? t.noProductRow} onClick={() => toggle(r)} className="inline-flex size-11 shrink-0 items-center justify-center rounded-md">
                      <ChevronDown className={cn('size-4 transition-transform', isOpen && 'rotate-180')} />
                    </button>
                  </div>
                  <dl className="flex flex-wrap gap-x-4 gap-y-1 px-3 pb-2">
                    {nums(r).map(([label, , n]) => (
                      <div key={label}>
                        <dt className="text-[11px] text-muted-foreground">{label}</dt>
                        <dd className="text-sm font-medium tabular-nums">{n ?? '–'}</dd>
                      </div>
                    ))}
                  </dl>
                  {isOpen && <div className="border-t p-3"><Videos videos={r.videos} /></div>}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
