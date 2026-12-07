import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Film, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { AccountSelect } from '@/components/AccountSelect'
import { Empty, Page, PageHeader } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { defaultUploadAccount } from '@/lib/activeAccount'
import { useMe } from '@/lib/me'
import { api, timeAgo, upload, type InputVideo, type Job } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { groupTakes } from '@/lib/takes'

export type TakeState = 'waiting' | 'editing' | 'done' | 'ready' | 'posted' | 'failed'

/** What the talent sees for a take, from its newest edit (none yet = waiting). Label it with `t.takes.state[...]`. */
export function takeState(jobs: Job[]): TakeState {
  const j = [...jobs].sort((a, b) => b.created - a.created)[0]
  if (!j) return 'waiting'
  if (j.status === 'done' && j.upload_state && j.upload_state !== 'ready') return 'posted'
  if (j.status === 'done') return j.ready ? 'ready' : 'done'
  if (j.status === 'failed' || j.status === 'canceled') return 'failed'
  return 'editing'
}

export default function MyTakes() {
  const t = useT()
  const qc = useQueryClient()
  const inputs = useQuery({ queryKey: ['inputs'], queryFn: () => api.get<InputVideo[]>('/api/inputs'), refetchInterval: 15000 })
  const jobs = useQuery({ queryKey: ['jobs'], queryFn: () => api.get<Job[]>('/api/jobs'), refetchInterval: 8000 })
  const [up, setUp] = useState<number | null>(null)
  const me = useMe().data
  const [pickedAccount, setAccount] = useState<string | null>(null) // null: not chosen here, the default applies
  const account = pickedAccount ?? (me ? defaultUploadAccount(me) : '')
  const fileRef = useRef<HTMLInputElement>(null)

  const onFiles = async (files: FileList | null) => {
    if (!files?.length || !account) return
    setUp(0)
    try {
      const names = await upload('/api/inputs', Array.from(files), 'files', setUp, { account_id: account })
      await qc.invalidateQueries({ queryKey: ['inputs'] })
      toast.success(t.takes.uploaded(names.length))
    } catch (e) {
      toast.error(t.takes.uploadFailed((e as Error).message))
    } finally {
      setUp(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const takes = [...(inputs.data || [])].sort((a, b) => b.modified - a.modified)
  // a take is named folder/file.mp4; a job keeps the full path of its video
  const stateOf = (name: string) => {
    const tail = `/${name.toLowerCase()}`
    return takeState((jobs.data || []).filter((j) => `/${j.video.replace(/\\/g, '/').toLowerCase()}`.endsWith(tail)))
  }

  return (
    <>
      <PageHeader title={t.takes.title} sub={t.takes.sub} />
      <Page className="grid max-w-2xl gap-4">
        <input ref={fileRef} type="file" accept="video/*,.mov,.mp4,.mkv" multiple hidden onChange={(e) => onFiles(e.target.files)} />
        <div className="grid gap-1">
          <span className="text-xs text-muted-foreground">{t.takes.account}</span>
          <AccountSelect value={account} onChange={setAccount} disabled={up !== null} />
        </div>
        <button
          disabled={up !== null || !account}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            onFiles(e.dataTransfer.files)
          }}
          className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-6 text-sm text-muted-foreground hover:border-primary hover:text-foreground"
        >
          {up === null ? (
            <>
              <Upload className="size-6" />
              <span>
                <b className="text-foreground">{t.takes.uploadVideos}</b>
                {t.takes.fromDevice}
                {!account && <span className="block text-xs">{t.takes.pickAccountFirst}</span>}
              </span>
            </>
          ) : (
            <div className="w-full max-w-xs">
              <p className="mb-2">{t.takes.uploading(Math.round(up * 100))}</p>
              <Progress value={up * 100} />
            </div>
          )}
        </button>

        {!inputs.isLoading && takes.length === 0 && <Empty icon={<Film className="size-8" />} title={t.takes.noTakes} />}
        {groupTakes(takes, t.takes.noAccount).map((g) => (
          <section key={g.account_id ?? 'none'} className="grid gap-1.5">
            <h2 className="text-xs font-medium text-muted-foreground">
              {g.account_name} ({g.takes.length})
            </h2>
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {g.takes.map((take) => (
                <li key={take.name} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 truncate">{take.name.split('/').pop()}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(take.modified)}</span>
                  <Badge variant="outline" className="shrink-0">{t.takes.state[stateOf(take.name)]}</Badge>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </Page>
    </>
  )
}
