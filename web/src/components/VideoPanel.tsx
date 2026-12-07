import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, ExternalLink, Loader2, PencilLine, Upload } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { DownloadButton, NeedsAccount } from '@/components/DownloadButton'
import { jobThumbUrl, StatusBadge, Thumb } from '@/components/common'
import { PostBox } from '@/components/upload/PostBox'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { api, jobTitle, type Job } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'

/** One video inside a pop-up: owner and uploader play it, download it, mark it ready and report it;
 *  everyone else sees the thumbnail only. */
export function VideoPanel({ job, onBack }: { job: Job; onBack?: () => void }) {
  const t = useT()
  const qc = useQueryClient()
  const role = useMe().data?.role
  const canAct = role === 'owner' || role === 'uploader'
  const mark = useMutation({
    mutationFn: (ready: boolean) => api.post<Job>(`/api/jobs/${job.id}/ready`, { ready }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['jobs'] })
      qc.invalidateQueries({ queryKey: ['job', job.id] })
      qc.invalidateQueries({ queryKey: ['upload'] })
    },
    onError: (e) => toast.error((e as Error).message),
  })
  return (
    <div className="grid min-w-0 gap-3">
      {onBack && (
        <button type="button" onClick={onBack} className="flex h-11 w-fit items-center gap-1.5 rounded-full pr-3 text-sm md:h-10 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> {t.products.detail.allVideos}
        </button>
      )}
      <div className="grid gap-1 pr-8">
        <DialogTitle className="truncate text-lg leading-6 font-medium">{jobTitle(job)}</DialogTitle>
        <DialogDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate">{[job.video_id, job.account_name].filter(Boolean).join(' · ')}</span>
          <StatusBadge job={job} />
        </DialogDescription>
      </div>
      {canAct ? (
        <>
          <div className="grid gap-1.5 rounded-lg border border-warn/40 bg-warn/10 p-3">
            <p className="flex items-start gap-2 text-sm">
              <PencilLine className="mt-0.5 size-4 shrink-0 text-warn" /> {t.products.detail.reviseHint}
            </p>
            <Button asChild variant="outline" className="h-11 bg-background md:h-10">
              <Link to={`/jobs/${job.id}`}>
                <ExternalLink /> {t.products.detail.goToJob}
              </Link>
            </Button>
          </div>
          {job.status === 'done' && job.has_output ? (
              <video controls playsInline preload="metadata" poster={jobThumbUrl(job) ?? undefined} src={`/api/jobs/${job.id}/video`} className="mx-auto aspect-[9/16] max-h-[60dvh] rounded-xl bg-black" />
          ) : (
            <Thumb src={jobThumbUrl(job)} className="mx-auto aspect-[9/16] max-h-[60dvh] rounded-xl" />
          )}
          {job.status === 'done' && (
            <div className="grid gap-2">
              {job.account_id ? <DownloadButton job={job} /> : <NeedsAccount />}
              {job.ready ? (
                <div className="grid gap-2 rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm">
                  <p className="flex items-center gap-2 font-medium text-primary">
                    <Upload className="size-4" /> {t.common.readyToUpload}
                    <button className="ml-auto flex h-11 items-center px-2 text-xs font-normal text-muted-foreground underline md:h-10" onClick={() => mark.mutate(false)} disabled={mark.isPending}>
                      {t.common.undo}
                    </button>
                  </p>
                  <PostBox job={job} />
                </div>
              ) : (
                <Button variant="secondary" className="h-11 md:h-10" onClick={() => mark.mutate(true)} disabled={mark.isPending}>
                  {mark.isPending ? <Loader2 className="animate-spin" /> : <Check />} {t.jobDetail.markReady}
                </Button>
              )}
            </div>
          )}
        </>
      ) : (
        <Thumb src={jobThumbUrl(job)} className="mx-auto aspect-[9/16] max-h-[60dvh] rounded-xl" />
      )}
    </div>
  )
}
