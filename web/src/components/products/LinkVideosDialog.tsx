import { useQuery } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { Link } from 'react-router-dom'
import { jobThumbUrl, Thumb } from '@/components/common'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, PLATFORM_NAMES, type LinkVideo } from '@/lib/api'
import { fmtDate, useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'
import { canOpen } from '@/lib/roles'

const ROW = 'flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-foreground/[0.04]'

/** The posted videos that carry one seller link, newest first. A video of another product (one
 *  that borrowed this link, e.g. an OMG Lipcream Ombre video carrying an OMG Lipcream link) says so. */
export function LinkVideosDialog({ linkId, label, productId, onClose }: { linkId: string; label: string; productId: string; onClose: () => void }) {
  const t = useT()
  const p = t.products
  const role = useMe().data?.role
  const openable = !!role && canOpen(role, '/jobs/x') // admins see the list but have no video pages
  const q = useQuery({ queryKey: ['link-videos', linkId], queryFn: () => api.get<LinkVideo[]>(`/api/links/${linkId}/videos`) })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] gap-3 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="pr-6">{p.linkVideos(label)}</DialogTitle>
          <DialogDescription className="sr-only">{p.linkVideos(label)}</DialogDescription>
        </DialogHeader>
        {q.isLoading && <p className="text-sm text-muted-foreground">{t.common.loading}</p>}
        {q.error && <p className="text-sm text-bad">{(q.error as Error).message}</p>}
        {q.data && q.data.length === 0 && <p className="text-sm text-muted-foreground">{p.linkVideosNone}</p>}
        {q.data && q.data.length > 0 && (
          <ul className="-mx-2 grid">
            {q.data.map((v) => {
              const body = (
                <>
                  <Thumb src={jobThumbUrl({ id: v.job_id, n_thumbs: v.n_thumbs, chosen_thumb: v.chosen_thumb, updated: v.updated })} className="aspect-[9/16] w-9 shrink-0 rounded-md" />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate text-sm font-medium">{[v.video_id ?? v.video_name, v.product_id !== productId ? p.otherProductVideo(v.product_name || v.product_id || '?') : null].filter(Boolean).join(' · ')}</span>
                    <span className="truncate text-xs text-muted-foreground">{[PLATFORM_NAMES[v.platform], v.account_name, v.reported_by_name, fmtDate(v.reported_at)].filter(Boolean).join(' · ')}</span>
                  </span>
                </>
              )
              return (
                <li key={`${v.job_id}-${v.platform}`} className="flex items-center gap-1">
                  {openable ? <Link to={`/jobs/${v.job_id}`} className={ROW}>{body}</Link> : <div className={ROW}>{body}</div>}
                  <a href={v.video_url} target="_blank" rel="noreferrer" aria-label={p.openPost} title={p.openPost} className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/8 hover:text-primary">
                    <ExternalLink className="size-4" />
                  </a>
                </li>
              )
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
