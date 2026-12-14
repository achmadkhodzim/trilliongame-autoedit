import { ChevronLeft, ChevronRight, Pencil } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { NeedsAccount } from '@/components/DownloadButton'
import { StatusBadge } from '@/components/common'
import { Button } from '@/components/ui/button'
import { jobTitle, PLATFORM_NAMES, type Job, type Platform } from '@/lib/api'
import { useT } from '@/lib/i18n'
import type { JobFilter } from '@/lib/jobFilters'
import { videoStage } from '@/lib/videoStage'
import { cn } from '@/lib/utils'

const PLATFORM_STYLE: Record<Platform, { on: string; off: string }> = {
  shopee: { on: 'bg-shopee border-shopee text-on-shopee', off: 'border-shopee text-shopee' },
  tiktok: { on: 'bg-tiktok border-tiktok text-on-tiktok', off: 'border-tiktok text-tiktok' },
}

/** The edit page's top row: which video, its product and account, where it stands, where it is posted, and prev/next through the Edit list's last tab (or the review queue). */
export function JobBar({ job, prev, next, left, tab, onChangeProduct }: { job: Job; prev?: Job; next?: Job; left: number; tab?: JobFilter; onChangeProduct?: () => void }) {
  const t = useT()
  const nav = useNavigate()
  const stage = videoStage(job)
  const go = (j?: Job) => {
    if (j) nav(`/jobs/${j.id}`, { replace: true })
  }
  return (
    <div className="col-span-full flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-card px-3 py-2">
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon" className="size-11 md:size-9" disabled={!prev} onClick={() => go(prev)} aria-label={t.stages.prev}>
          <ChevronLeft />
        </Button>
        <span className="font-mono text-sm">{job.video_id ?? jobTitle(job)}</span>
        <Button variant="ghost" size="icon" className="size-11 md:size-9" disabled={!next} onClick={() => go(next)} aria-label={t.stages.next}>
          <ChevronRight />
        </Button>
      </div>

      {job.product_id && job.product_name ? (
        <div className="flex min-w-0 items-center gap-2">
          <img
            src={`/api/products/${job.product_id}/photo`}
            alt=""
            className="size-6 shrink-0 rounded object-cover"
            onError={(e) => { e.currentTarget.style.display = 'none' }}
          />
          <Link to={`/products/${job.product_id}`} className="flex min-h-11 min-w-0 items-center text-sm font-medium hover:underline md:min-h-0">
            <span className="min-w-0 truncate">{job.product_name}</span>
          </Link>
          {onChangeProduct && (
            <Button variant="ghost" size="icon" className="size-11 md:size-8" onClick={onChangeProduct} aria-label={t.stages.changeProduct}>
              <Pencil className="size-3.5" />
            </Button>
          )}
        </div>
      ) : (
        <span className="text-sm text-muted-foreground">
          {job.status === 'needs_product' ? t.jobDetail.productLinkNeeded : t.jobDetail.matchingProduct}
        </span>
      )}

      {job.account_id ? <span className="text-sm text-muted-foreground">{job.account_name}</span> : <NeedsAccount />}

      {stage ? (
        <span className="rounded-full border bg-accent px-2.5 py-0.5 text-xs font-medium">{t.stages.stage[stage]}</span>
      ) : (
        <StatusBadge job={job} />
      )}

      {job.status === 'done' && (
        <div className="flex items-center gap-1.5">
          {(['shopee', 'tiktok'] as const).map((p) => {
            const posted = job.upload_state === p || job.upload_state === 'both'
            const name = PLATFORM_NAMES[p]
            return (
              <span
                key={p}
                title={posted ? t.stages.posted(name) : t.stages.notPosted(name)}
                className={cn('rounded-full border px-2 py-0.5 text-xs font-medium', posted ? PLATFORM_STYLE[p].on : PLATFORM_STYLE[p].off)}
              >
                {name}
                <span className="sr-only">{posted ? t.stages.posted(name) : t.stages.notPosted(name)}</span>
              </span>
            )
          })}
        </div>
      )}

      {left > 0 && <span className="ml-auto text-sm text-muted-foreground">{!tab || tab === 'review' ? t.stages.moreToReview(left) : t.stages.moreInTab(left, t.jobs.filters[tab])}</span>}
    </div>
  )
}
