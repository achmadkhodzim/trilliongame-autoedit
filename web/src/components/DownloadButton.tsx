import { useMutation } from '@tanstack/react-query'
import { Download, Loader2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api, type Job } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'

/** One download: the edit with the chosen cover as its first frames, named from the product.
 * The server makes the file on the first click (a few seconds) and keeps it.
 * `onDone` runs once the download has been recorded and started (the Upload list refreshes). */
export function DownloadButton({ job, onDone, compact = false, className }: { job: Pick<Job, 'id' | 'status' | 'n_thumbs' | 'download_name'>; onDone?: () => void; compact?: boolean; className?: string }) {
  const t = useT()
  const dl = useMutation({
    mutationFn: () => api.post<{ name: string; url: string }>(`/api/jobs/${job.id}/download`),
    onSuccess: ({ name, url }) => {
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      onDone?.()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const tt = t.jobDetail.download
  const help = job.status !== 'done' ? tt.waitFinish : job.n_thumbs ? (job.download_name ? tt.withCoverAs(job.download_name) : tt.withCover) : tt.noCover
  const button = (
    <Button size={compact ? 'sm' : 'default'} className={className} title={compact ? help : undefined} disabled={dl.isPending || !job.n_thumbs || job.status !== 'done'} onClick={() => dl.mutate()}>
      {dl.isPending ? <Loader2 className="animate-spin" /> : <Download />}
      {dl.isPending ? tt.preparing : t.common.download}
    </Button>
  )
  if (compact) return button // a table row: the help text is the button's tooltip
  return (
    <div className="grid gap-1">
      {button}
      <p className="truncate text-center text-xs text-muted-foreground">{help}</p>
    </div>
  )
}

/** Shown instead of Download and Report when the video has no account: the server refuses both.
 * Only the owner can set one, so for them the text leads to the Jobs list. */
export function NeedsAccount({ className }: { className?: string }) {
  const t = useT()
  const isOwner = useMe().data?.role === 'owner'
  return isOwner ? (
    <Link to="/jobs" className={`text-sm text-primary underline-offset-2 hover:underline ${className ?? ''}`}>
      {t.jobDetail.download.needsAccount}
    </Link>
  ) : (
    <span className={`text-sm text-muted-foreground ${className ?? ''}`}>{t.jobDetail.download.needsAccount}</span>
  )
}
