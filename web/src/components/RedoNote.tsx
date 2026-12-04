import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, MessageSquareWarning, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { api, type Job } from '@/lib/api'

interface Fix {
  id: string
  kind: 'cut' | 'restore' | 'caption' | 'hook_off'
  label: string
  reason?: string
}
interface FixState {
  applied: Fix[]
  notes: { note: string; at: number }[]
  proposal: { note: string; fixes: Fix[]; not_possible: string[] } | null
}

/** Redo tab: the user writes what is wrong, the LLM proposes fixes, the user ticks the right
 * ones and re-renders. Applied fixes stay with the edit and can be taken out again. */
export function RedoNote({ job }: { job: Job }) {
  const qc = useQueryClient()
  const key = ['job-fixes', job.id]
  const { data } = useQuery({ queryKey: key, queryFn: () => api.get<FixState>(`/api/jobs/${job.id}/fixes`) })
  const [note, setNote] = useState('')
  const [off, setOff] = useState<Set<string>>(new Set())
  const proposal = data?.proposal
  useEffect(() => setOff(new Set()), [proposal])
  const busy = job.status === 'running' || job.status === 'queued'
  const set = (r: FixState) => qc.setQueryData(key, r)
  const queued = () => {
    toast.success('Queued again with your fixes')
    qc.invalidateQueries({ queryKey: key })
    qc.invalidateQueries({ queryKey: ['job', job.id] })
    qc.invalidateQueries({ queryKey: ['jobs'] })
  }
  const propose = useMutation({
    mutationFn: () => api.post<FixState>(`/api/jobs/${job.id}/fixes/propose`, { note }),
    onSuccess: (r) => {
      set(r)
      if (!r.proposal?.fixes.length) toast.message('No fix found in that note. Try naming the words or the time.')
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const apply = useMutation({
    mutationFn: (ids: string[]) => api.post<Job>(`/api/jobs/${job.id}/fixes/apply`, { ids }),
    onSuccess: () => {
      setNote('')
      queued()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const discard = useMutation({ mutationFn: () => api.del<FixState>(`/api/jobs/${job.id}/fixes/proposal`), onSuccess: set })
  const remove = useMutation({
    mutationFn: (fid: string) => api.del<FixState>(`/api/jobs/${job.id}/fixes/${fid}`),
    onSuccess: queued,
    onError: (e) => toast.error((e as Error).message),
  })
  const picked = (proposal?.fixes || []).filter((f) => !off.has(f.id))
  const toggle = (id: string) =>
    setOff((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MessageSquareWarning className="size-4" /> Something wrong in the video?
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        {!proposal && (
          <>
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder={'Describe it with the time or the words, e.g. "0:12 masih ada \'jadi gini\', buang aja", "kata serumnya di 0:31 kepotong", "caption 0:20 harusnya serumnya", "hook-nya gak usah"'}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={!note.trim() || propose.isPending || busy} onClick={() => propose.mutate()}>
                {propose.isPending && <Loader2 className="animate-spin" />}
                {propose.isPending ? 'Reading your note…' : 'Find fixes'}
              </Button>
              <span className="text-xs text-muted-foreground">
                {busy ? 'Wait until this edit finishes.' : 'You check the fixes before anything is re-rendered. It can cut, put back cut words, fix caption words and remove the hook.'}
              </span>
            </div>
          </>
        )}
        {proposal && (
          <div className="grid gap-2">
            <p className="text-xs text-muted-foreground">
              Your note: <span className="text-foreground">“{proposal.note}”</span>
            </p>
            {proposal.fixes.length ? (
              <ul className="grid gap-1.5">
                {proposal.fixes.map((f) => (
                  <li key={f.id}>
                    <label className="flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm hover:bg-accent/50">
                      <input type="checkbox" checked={!off.has(f.id)} onChange={() => toggle(f.id)} className="mt-0.5 size-4 accent-primary" />
                      <span className="min-w-0">
                        {f.label}
                        {f.reason && <span className="block text-xs text-muted-foreground">{f.reason}</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No fix found in that note. Try naming the words or the time.</p>
            )}
            {proposal.not_possible.length > 0 && (
              <p className="text-xs text-amber-300">Can't do from a note yet: {proposal.not_possible.join(' · ')}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button disabled={!picked.length || apply.isPending || busy} onClick={() => apply.mutate(picked.map((f) => f.id))}>
                {apply.isPending && <Loader2 className="animate-spin" />}
                Apply {picked.length} fix{picked.length === 1 ? '' : 'es'} & re-render
              </Button>
              <Button
                variant="ghost"
                disabled={discard.isPending}
                onClick={() => {
                  setNote(proposal.note)
                  discard.mutate()
                }}
              >
                Change the note
              </Button>
            </div>
          </div>
        )}
        {!!data?.applied.length && (
          <div className="grid gap-1 border-t pt-3">
            <p className="text-xs font-medium text-muted-foreground">Your fixes in this edit</p>
            {data.applied.map((f) => (
              <div key={f.id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{f.label}</span>
                <button
                  type="button"
                  title="Take this fix out (re-renders)"
                  aria-label={`Take out: ${f.label}`}
                  disabled={busy || remove.isPending}
                  onClick={() => remove.mutate(f.id)}
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
