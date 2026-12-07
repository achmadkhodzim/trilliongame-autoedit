import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { jobThumbUrl, StatusBadge, Thumb } from '@/components/common'
import { Segmented } from '@/components/Segmented'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { VideoPanel } from '@/components/VideoPanel'
import { jobTitle } from '@/lib/api'
import { jobMatches } from '@/lib/jobFilters'
import { fmtDate, useT } from '@/lib/i18n'
import { useJobs } from '@/pages/Jobs'

type Shown = 'review' | 'ready' | 'all'

/** A product's videos in a pop-up: To review / Ready to upload / All; picking one swaps the body to that video.
 *  `initial="done"` opens on To review, or on Ready when nothing waits for review. */
export function ProductVideosDialog({ productId, initial, open, onOpenChange }: { productId: string; initial: 'done' | 'all'; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT()
  const d = t.products.detail
  const { data: jobs = [] } = useJobs(productId)
  const [chosen, setShown] = useState<Shown | null>(initial === 'all' ? 'all' : null)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const picked = jobs.find((j) => j.id === pickedId)
  const shown: Shown = chosen ?? (jobs.some((j) => jobMatches(j, 'review')) ? 'review' : 'ready')
  const rows = shown === 'all' ? jobs : jobs.filter((j) => jobMatches(j, shown))
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] gap-3 overflow-y-auto sm:max-w-lg">
        {picked ? (
          <VideoPanel job={picked} onBack={() => setPickedId(null)} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{d.videosSection}</DialogTitle>
              <DialogDescription className="sr-only">{d.videosSection}</DialogDescription>
            </DialogHeader>
            <Segmented
              label={d.videosSection}
              value={shown}
              onChange={setShown}
              options={[
                { value: 'review', label: t.jobs.filters.review },
                { value: 'ready', label: t.jobs.filters.ready },
                { value: 'all', label: d.videosAll },
              ]}
            />
            {rows.length ? (
              <ul className="-mx-2 grid">
                {rows.map((j) => (
                  <li key={j.id}>
                    <button type="button" onClick={() => setPickedId(j.id)} className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-foreground/[0.04]">
                      <Thumb src={jobThumbUrl(j)} className="aspect-[9/16] w-9 shrink-0 rounded-md" />
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate text-sm font-medium">{jobTitle(j)}</span>
                        <span className="truncate text-xs text-muted-foreground">{[j.video_id, j.account_name, fmtDate(j.created)].filter(Boolean).join(' · ')}</span>
                      </span>
                      <StatusBadge job={j} />
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{d.noJobs}</p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
