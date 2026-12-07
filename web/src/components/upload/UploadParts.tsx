import { Check, CheckCheck, ExternalLink } from 'lucide-react'
import { PLATFORM_NAMES } from '@/components/upload/ReportPanel'
import { PLATFORMS } from '@/components/upload/ReportButtons'
import { Badge } from '@/components/ui/badge'
import { fmtSec, type Platform, type UploadVideo } from '@/lib/api'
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

export function StateBadge({ state, pop = false }: { state: UploadVideo['state']; pop?: boolean }) {
  const t = useT()
  return (
    <Badge className={cn(STATE_STYLE[state], pop && 'animate-in fade-in zoom-in-50 duration-300 ease-out')}>
      {state === 'both' ? <CheckCheck /> : state !== 'ready' && <Check />}
      {t.upload.state[state]}
    </Badge>
  )
}

export function ReportChips({ v }: { v: UploadVideo }) {
  const t = useT()
  return PLATFORMS.filter((p) => v.posts[p]).map((p) => {
    const r = v.posts[p]!
    return (
      <a
        key={p}
        href={r.video_url}
        target="_blank"
        rel="noreferrer"
        className={cn('inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap hover:border-primary hover:text-primary', TINT[p])}
        title={t.upload.reportedBy(r.reported_by_name, when(r.reported_at))}
      >
        {PLATFORM_NAMES[p]} · {t.upload.nLinks(r.link_ids.length)} <ExternalLink className="size-3" />
      </a>
    )
  })
}
