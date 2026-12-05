import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Film, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Empty, Page, PageHeader } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { api, timeAgo, upload, type InputVideo, type Job } from '@/lib/api'

/** What the talent sees for a take, from its newest edit (none yet = waiting). */
export function takeState(jobs: Job[]): 'Waiting' | 'Editing' | 'Done' | 'Ready to upload' | 'Failed' {
  const j = [...jobs].sort((a, b) => b.created - a.created)[0]
  if (!j) return 'Waiting'
  if (j.status === 'done') return j.ready ? 'Ready to upload' : 'Done'
  if (j.status === 'failed' || j.status === 'canceled') return 'Failed'
  return 'Editing'
}

export default function MyTakes() {
  const qc = useQueryClient()
  const inputs = useQuery({ queryKey: ['inputs'], queryFn: () => api.get<InputVideo[]>('/api/inputs'), refetchInterval: 15000 })
  const jobs = useQuery({ queryKey: ['jobs'], queryFn: () => api.get<Job[]>('/api/jobs'), refetchInterval: 8000 })
  const [up, setUp] = useState<number | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return
    setUp(0)
    try {
      const names = await upload('/api/inputs', Array.from(files), 'files', setUp)
      await qc.invalidateQueries({ queryKey: ['inputs'] })
      toast.success(`Uploaded ${names.length} video${names.length > 1 ? 's' : ''}`)
    } catch (e) {
      toast.error(`Upload failed: ${(e as Error).message}`)
    } finally {
      setUp(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const takes = [...(inputs.data || [])].sort((a, b) => b.modified - a.modified)
  const stateOf = (name: string) => takeState((jobs.data || []).filter((j) => j.video_name === name))

  return (
    <>
      <PageHeader title="My takes" sub="Upload a take and follow its edit" />
      <Page className="grid max-w-2xl gap-4">
        <input ref={fileRef} type="file" accept="video/*,.mov,.mp4,.mkv" multiple hidden onChange={(e) => onFiles(e.target.files)} />
        <button
          disabled={up !== null}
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
                <b className="text-foreground">Upload videos</b> from this device (or drop here)
              </span>
            </>
          ) : (
            <div className="w-full max-w-xs">
              <p className="mb-2">Uploading… {Math.round(up * 100)}%</p>
              <Progress value={up * 100} />
            </div>
          )}
        </button>

        {!inputs.isLoading && takes.length === 0 && <Empty icon={<Film className="size-8" />} title="No takes yet" />}
        {takes.length > 0 && (
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {takes.map((t) => (
              <li key={t.name} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                <span className="min-w-0 flex-1 truncate">{t.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(t.modified)}</span>
                <Badge variant="outline" className="shrink-0">{stateOf(t.name)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Page>
    </>
  )
}
