import { useQuery } from '@tanstack/react-query'
import { Copy, ExternalLink } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { PctBadge } from '@/components/PctBadge'
import { LinkPhoto } from '@/components/products/LinkPhoto'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { api, PLATFORM_NAMES, type Platform, type PostReport, type Product, type ProductLink } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { useT } from '@/lib/i18n'
import { linkName } from '@/lib/links'
import { statLine } from '@/lib/linkStats'
import { rp } from '@/lib/productTable'

export interface LinkItem { link: ProductLink; product: Product }

/** Same popover from a post's link ids, numbered in the order they went into the post (the report's
 *  1, 2, 3…). The products (and their links) load only when it opens. */
export function PostLinksPopover({ title, linkIds, children }: { title: string; linkIds: string[]; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="grid w-96 max-w-[calc(100vw-2rem)] gap-2 p-3">
        <p className="text-xs text-muted-foreground">{title}</p>
        <NumberedLinks linkIds={linkIds} />
      </PopoverContent>
    </Popover>
  )
}

/** A video's posts, each with its links numbered in the post's order; loads when it opens. */
export function JobLinksPopover({ jobId, title, children }: { jobId: string; title: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="grid max-h-[70dvh] w-96 max-w-[calc(100vw-2rem)] gap-2 overflow-y-auto p-3">
        <p className="text-xs text-muted-foreground">{title}</p>
        <JobLinks jobId={jobId} />
      </PopoverContent>
    </Popover>
  )
}

function JobLinks({ jobId }: { jobId: string }) {
  const t = useT()
  const posts = useQuery({ queryKey: ['job-posts', jobId], queryFn: () => api.get<Partial<Record<Platform, PostReport>>>(`/api/jobs/${jobId}/posts`) })
  if (!posts.data) return <p className="text-xs text-muted-foreground">{t.common.loading}</p>
  const entries = (Object.entries(posts.data) as [Platform, PostReport][]).filter(([, r]) => r.ok !== false && r.link_ids.length > 0)
  return (
    <>
      {entries.map(([platform, r]) => (
        <section key={platform} className="grid gap-1.5">
          {entries.length > 1 && <p className="text-xs font-medium">{PLATFORM_NAMES[platform]}</p>}
          <NumberedLinks linkIds={r.link_ids} />
        </section>
      ))}
    </>
  )
}

function NumberedLinks({ linkIds }: { linkIds: string[] }) {
  const t = useT()
  const products = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/api/products') })
  if (!products.data) return <p className="text-xs text-muted-foreground">{t.common.loading}</p>
  const byId = new Map<string, LinkItem>()
  for (const p of products.data) for (const l of p.links ?? []) byId.set(l.id, { link: l, product: p })
  return (
    <ol className="grid divide-y">
      {linkIds.map((id, i) => {
        const hit = byId.get(id)
        return hit ? (
          <VideoLinkCard key={id} link={hit.link} product={hit.product} n={i + 1} />
        ) : (
          <li key={id} className="flex items-center gap-2.5 py-2.5 text-xs text-muted-foreground first:pt-0 last:pb-0">
            <OrderNo n={i + 1} />
            {t.upload.removedLink(id)}
          </li>
        )
      })}
    </ol>
  )
}

/** The link's place in the post, as ticked in the report. */
function OrderNo({ n }: { n: number }) {
  return <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground tabular-nums">{n}</span>
}

/** One link in a video's link list: photo, two-line title, seller and price, commission, then copy and open. */
export function VideoLinkCard({ link, product, n }: { link: ProductLink; product: Product; n?: number }) {
  const t = useT()
  const label = linkName(link, t)
  const s = link.stats ?? {}
  const where = [link.platform === 'shopee' ? 'Shopee' : 'TikTok', link.seller].filter(Boolean).join(' · ')
  const nums = [s.price != null ? rp(s.price) : '', link.platform === 'shopee' ? statLine(s, t, { pct: false }) : ''].filter(Boolean).join(' · ')
  const pctVal = link.platform === 'shopee' && !s.no_offer && s.commission_pct != null ? s.commission_pct : null
  return (
    <li className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0">
      {n != null && <OrderNo n={n} />}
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
