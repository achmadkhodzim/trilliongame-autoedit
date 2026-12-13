import type { Product, ProductLink } from '@/lib/api'
import { fmtDate, useT } from '@/lib/i18n'
import { statLine } from '@/lib/linkStats'
import { linkName, videoCount } from '@/lib/links'
import { rp } from '@/lib/productTable'
import { cn } from '@/lib/utils'
import { LinkPhoto } from './LinkPhoto'
import { PctBadge } from '@/components/PctBadge'

/** One link at a glance: photo, listing title, "seller · price", and (unless `compact`) commission,
 *  sold a month, videos and when it was last used. No actions; table rows (compact, the numbers
 *  have their own columns) and the report's link picker share it. */
export function LinkSummary({ link, product, compact, onPhoto, className }: { link: ProductLink; product: Product; compact?: boolean; onPhoto?: () => void; className?: string }) {
  const t = useT()
  const s = link.stats ?? {}
  const sellerPrice = [link.seller, s.price != null ? rp(s.price) : null].filter(Boolean).join(' · ')
  const numbers = [
    statLine(s, t, { pct: false }),
    videoCount(link.videos ?? link.posts, t),
    link.last_post ? fmtDate(link.last_post, { day: 'numeric', month: 'short' }) : t.products.neverUsed,
  ].filter(Boolean)
  const photo = <LinkPhoto link={link} product={product} className="aspect-square size-11 shrink-0 rounded-md" />
  return (
    <div className={cn('flex min-w-0 items-center gap-2.5', !link.active && 'opacity-60', className)}>
      {onPhoto ? (
        <button type="button" onClick={(e) => { e.stopPropagation(); onPhoto() }} className="shrink-0 cursor-zoom-in overflow-hidden rounded-md" aria-label={t.products.linkPhotoOf(linkName(link, t))}>
          {photo}
        </button>
      ) : (
        photo
      )}
      <div className="grid min-w-0 gap-0.5">
        <span className="line-clamp-2 leading-snug font-medium">{linkName(link, t)}</span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <span className={cn('shrink-0', link.platform === 'shopee' ? 'text-shopee' : 'text-tiktok')}>{link.platform === 'shopee' ? 'Shopee' : 'TikTok'}</span>
          {sellerPrice && <span className="truncate">· {sellerPrice}</span>}
          {!link.active && <span className="shrink-0 text-warn">· {t.products.inactive}</span>}
        </span>
        {!compact && (
          <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            {link.platform === 'shopee' && !s.no_offer && s.commission_pct != null && <PctBadge value={s.commission_pct} />}
            {numbers.join(' · ')}
          </span>
        )}
      </div>
    </div>
  )
}
