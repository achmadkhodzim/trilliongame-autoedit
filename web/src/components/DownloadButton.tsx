import { useMutation } from '@tanstack/react-query'
import { Download, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api, type Job } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'
import { canShareVideo, fetchVideoFile, shareFile } from '@/lib/saveVideo'

/** The video kept after fetching, per button, so the "tap to save" tap can share it at once (a share needs a fresh tap). */
const kept = new WeakMap<HTMLButtonElement, File>()

function plainDownload(name: string, url: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/** Save video: on an iPhone with a secure page the share sheet opens ("Save Video" puts it in Photos);
 * everywhere else (plain http on the Wi-Fi, other devices, files over 100 MB, a failed fetch) it is a plain download.
 * The server makes the file with the cover on the first click (a few seconds) and keeps it.
 * `onDone` runs once the download has been recorded (the Upload list refreshes), not after sharing. */
export function DownloadButton({ job, onDone, compact = false, className }: { job: Pick<Job, 'id' | 'status' | 'n_thumbs' | 'download_name'>; onDone?: () => void; compact?: boolean; className?: string }) {
  const t = useT()
  const tt = t.jobDetail.download
  const ref = useRef<HTMLButtonElement>(null)
  const [phase, setPhase] = useState<{ kind: 'idle' | 'tap' | 'again' } | { kind: 'fetching'; pct: number }>({ kind: 'idle' })

  // a different job, or a re-made cover/name on the same button: the kept video is stale
  useEffect(() => {
    if (ref.current) kept.delete(ref.current)
    setPhase({ kind: 'idle' })
  }, [job.id, job.n_thumbs, job.download_name])

  const share = async (file: File) => {
    try {
      const r = await shareFile(navigator, file)
      setPhase({ kind: r === 'blocked' ? 'tap' : 'again' })
    } catch (e) {
      setPhase({ kind: 'tap' })
      toast.error((e as Error).message)
    }
  }
  const afterPost = async ({ name, url }: { name: string; url: string }) => {
    onDone?.()
    if (!canShareVideo(navigator)) return plainDownload(name, url)
    setPhase({ kind: 'fetching', pct: 0 })
    let file: File | 'too_big'
    try {
      file = await fetchVideoFile(url, name, (pct) => setPhase({ kind: 'fetching', pct }))
    } catch {
      setPhase({ kind: 'idle' })
      return plainDownload(name, url)
    }
    if (file === 'too_big') {
      setPhase({ kind: 'idle' })
      return plainDownload(name, url)
    }
    if (ref.current) kept.set(ref.current, file)
    await share(file)
  }
  const dl = useMutation({
    mutationFn: () => api.post<{ name: string; url: string }>(`/api/jobs/${job.id}/download`),
    onSuccess: (r) => {
      void afterPost(r) // not returned: the mutation must leave 'pending' so the fetch/share labels show
    },
    onError: (e) => toast.error((e as Error).message),
  })

  const onClick = () => {
    const file = ref.current ? kept.get(ref.current) : undefined
    if (file) void share(file)
    else dl.mutate()
  }
  const busy = dl.isPending || phase.kind === 'fetching'
  const label = phase.kind === 'fetching' ? tt.fetching(phase.pct) : dl.isPending ? tt.preparing : phase.kind === 'tap' ? tt.tapToSave : phase.kind === 'again' ? tt.saveAgain : tt.save
  const help = job.status !== 'done' ? tt.waitFinish : job.n_thumbs ? (job.download_name ? tt.withCoverAs(job.download_name) : tt.withCover) : tt.noCover
  const button = (
    <Button ref={ref} size={compact ? 'sm' : 'default'} className={className} title={compact ? help : undefined} disabled={busy || !job.n_thumbs || job.status !== 'done'} onClick={onClick}>
      {busy ? <Loader2 className="animate-spin" /> : <Download />}
      {label}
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
