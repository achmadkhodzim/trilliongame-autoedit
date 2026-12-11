import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { jobThumbUrl, Thumb } from '@/components/common'
import { DownloadButton, NeedsAccount } from '@/components/DownloadButton'
import { CaptionPanel } from '@/components/upload/CaptionPanel'
import { ProductName } from '@/components/upload/ProductName'
import { ReportButtons, TAP } from '@/components/upload/ReportButtons'
import { downloadsText, facts, ReportChips, StateBadge } from '@/components/upload/UploadParts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { jobTitle, type Platform, type UploadVideo } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { afterReport } from '@/lib/uploadState'
import { cn } from '@/lib/utils'

const LIT_CARD: Record<Platform, string> = { shopee: 'bg-shopee/15', tiktok: 'bg-tiktok/15' }

/** One video as a card, for phones. The caption is closed until asked for. */
export function UploadCard({ v, lit, onDone, onReport }: { v: UploadVideo; lit: Platform | null; onDone: () => void; onReport: (p: Platform) => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const state = lit ? afterReport(v.state, lit) : v.state
  return (
    <Card className={cn('gap-3 p-3 transition-colors duration-500 ease-out', lit && LIT_CARD[lit])}>
      <div className="flex gap-3">
        <Link to={`/jobs/${v.id}`} className="block w-16 shrink-0 self-start overflow-hidden rounded-md ring-primary focus-visible:ring-2" aria-label={t.upload.openName(jobTitle(v))}>
          <Thumb src={jobThumbUrl(v)} className="aspect-[9/16] w-full" />
        </Link>
        <div className="grid min-w-0 flex-1 content-start gap-1">
          <Link to={`/jobs/${v.id}`} className="truncate font-semibold hover:text-primary">
            {jobTitle(v)}
          </Link>
          <p className="text-xs tabular-nums text-muted-foreground">{[v.video_id, ...facts(v)].filter(Boolean).join(' · ')}</p>
          <ProductName id={v.product_id} name={v.product_name} className="text-sm" />
          <p className="truncate text-xs text-muted-foreground">{v.account_name ? <span className="text-foreground/90">{v.account_name}</span> : <NeedsAccount className="text-xs" />}</p>
          <p className="truncate text-[11px] text-muted-foreground">{downloadsText(v, t)}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <StateBadge key={state} state={state} pop={!!lit} noTiktok={v.posts.tiktok?.ok === false} />
            <ReportChips v={v} />
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {v.account_id && (
          <DownloadButton compact className={TAP} job={{ id: v.id, status: v.status, n_thumbs: v.has_cover ? 1 : 0, download_name: v.download_name }} onDone={onDone} />
        )}
        <Button size="sm" variant="outline" className={cn(TAP, !v.account_id && 'col-span-2')} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t.upload.caption.hide : t.upload.caption.show}
          <ChevronDown className={cn('transition-transform', open && 'rotate-180')} />
        </Button>
        {v.account_id && <ReportButtons v={v} lit={lit} onReport={onReport} />}
      </div>
      {open && <CaptionPanel v={v} />}
    </Card>
  )
}
