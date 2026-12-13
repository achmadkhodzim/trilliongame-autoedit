import { Ban, Check, CheckCheck, ExternalLink, Link2 } from 'lucide-react'
import { PostLinksPopover } from '@/components/products/VideoLinks'
import { PLATFORMS } from '@/components/upload/ReportButtons'
import { Badge } from '@/components/ui/badge'
import { fmtSec, PLATFORM_NAMES, type Platform, type UploadVideo } from '@/lib/api'
import { fmtDate, fmtTime, useT, type Messages } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** Solid labels, dark text on each colour so they read at a glance. */
const STATE_STYLE: Record<UploadVideo['state'], string> = {
  ready: 'bg-bad text-on-bad',
  shopee: 'bg-shopee font-bold text-on-shopee',
  tiktok: 'bg-tiktok text-on-tiktok',
  both: 'bg-ok text-on-ok',
}
const TINT: Record<Platform, string> = { shopee: 'border-shopee text-shopee', tiktok: 'border-tiktok text-tiktok' }

/** "10:12", or "6 Dec 10:12" when it was not today. */
export function when(ts: number): string {
  const t = fmtTime(ts)
  return new Date(ts * 1000).toDateString() === new Date().toDateString() ? t : `${fmtDate(ts, { day: 'numeric', month: 'short' })} ${t}`
}

export function facts(v: UploadVideo): string[] {
  const st = v.stats
  return [st?.duration_out ? fmtSec(st.duration_out) : null, st?.size_mb ? `${Math.round(st.size_mb)} MB` : null].filter((x): x is string => !!x)
}

export function downloadsText(v: UploadVideo, t: Messages): string {
  const dl = v.downloads
  return dl.count > 0 && dl.last_at ? `${t.upload.downloadedBy(dl.last_by ?? t.upload.someone, when(dl.last_at))}${dl.count > 1 ? t.upload.downloadedTimes(dl.count) : ''}` : t.upload.notDownloaded
}

/** `noTiktok`: the TikTok report says "not OK", so TikTok is settled without a post: "Not for
 *  TikTok" (Shopee still to do, in a quiet colour) or "Shopee · not for TikTok" (all done). */
export function StateBadge({ state, pop = false, noTiktok = false }: { state: UploadVideo['state']; pop?: boolean; noTiktok?: boolean }) {
  const t = useT()
  const no = noTiktok && (state === 'tiktok' || state === 'both') ? state : null
  return (
    <Badge className={cn(no === 'tiktok' ? 'bg-muted text-foreground' : STATE_STYLE[state], pop && 'animate-in fade-in zoom-in-50 duration-300 ease-out')}>
      {no === 'tiktok' ? <Ban /> : state === 'both' ? <CheckCheck /> : state !== 'ready' && <Check />}
      {no ? t.upload.stateNoTiktok[no] : t.upload.state[state]}
    </Badge>
  )
}

export function ReportChips({ v }: { v: UploadVideo }) {
  const t = useT()
  return PLATFORMS.filter((p) => v.posts[p]).map((p) => {
    const r = v.posts[p]!
    if (r.ok === false) {
      return (
        <span
          key={p}
          className="inline-flex w-fit max-w-72 items-center gap-1 rounded-full border border-bad px-2 py-0.5 text-xs text-bad"
          title={`${t.upload.notOkTitle(PLATFORM_NAMES[p])}: ${r.reason ?? ''}
${t.upload.reportedBy(r.reported_by_name, when(r.reported_at))}`}
        >
          <Ban className="size-3 shrink-0" />
          <span className="shrink-0 whitespace-nowrap">{t.upload.notOkChip(PLATFORM_NAMES[p])}</span>
          {r.reason && <span className="min-w-0 truncate text-foreground/80">· {r.reason}</span>}
        </span>
      )
    }
    return (
      <span key={p} className={cn('inline-flex w-fit items-center rounded-full border text-xs whitespace-nowrap', TINT[p])}>
        <a
          href={r.video_url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-l-full py-0.5 pr-1.5 pl-2 hover:text-primary"
          title={t.upload.reportedBy(r.reported_by_name, when(r.reported_at))}
        >
          {PLATFORM_NAMES[p]} <ExternalLink className="size-3" />
        </a>
        {r.link_ids.length > 0 ? (
          <PostLinksPopover title={t.upload.postLinks(PLATFORM_NAMES[p])} linkIds={r.link_ids}>
            <button type="button" className="inline-flex items-center gap-1 rounded-r-full border-l border-current/25 py-0.5 pr-2 pl-1.5 hover:text-primary" aria-label={t.upload.postLinks(PLATFORM_NAMES[p])}>
              <Link2 className="size-3" aria-hidden /> {t.upload.nLinks(r.link_ids.length)}
            </button>
          </PostLinksPopover>
        ) : (
          <span className="border-l border-current/25 py-0.5 pr-2 pl-1.5">{t.upload.nLinks(0)}</span>
        )}
      </span>
    )
  })
}
