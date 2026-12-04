import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Loader2, MessageSquareText, MessageSquareWarning, SlidersHorizontal, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { useNow } from '@/components/jobActivity'
import { TimelineEditor } from '@/components/timeline/TimelineEditor'
import { api, fmtSec, type Job } from '@/lib/api'
import { cn } from '@/lib/utils'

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
  reading: { state: 'reading' | 'failed'; note: string; started: number; error: string | null } | null
}

type Mode = 'note' | 'timeline'

/** Redo tab, two ways to fix the cut: describe what is wrong (a note the LLM turns into fixes
 * the user ticks), or fix it by hand on the timeline. */
export function RedoNote({ job, onDirtyChange }: { job: Job; onDirtyChange?: (dirty: boolean) => void }) {
  // the choice survives switching tabs and reloads (the timeline is opened only when chosen)
  const modeKey = `redo-mode-${job.id}`
  const [mode, setModeState] = useState<Mode>(() => (sessionStorage.getItem(modeKey) === 'timeline' ? 'timeline' : 'note'))
  const [tlDirty, setTlDirty] = useState(false)
  const onDirty = useCallback(
    (d: boolean) => {
      setTlDirty(d)
      onDirtyChange?.(d)
    },
    [onDirtyChange],
  )
  const setMode = (m: Mode) => {
    if (m === mode) return
    if (mode === 'timeline' && tlDirty && !confirm('Discard unsaved timeline changes?')) return
    sessionStorage.setItem(modeKey, m)
    setModeState(m)
  }
  return (
    <Card>
      <CardHeader className="grid gap-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <MessageSquareWarning className="size-4" /> Something wrong in the video?
        </CardTitle>
        <div className="flex w-fit gap-1 rounded-lg border p-1" role="tablist" aria-label="How to fix it">
          {(
            [
              ['note', "Describe what's wrong", MessageSquareText],
              ['timeline', 'Fix on the timeline', SlidersHorizontal],
            ] as const
          ).map(([m, label, Icon]) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm',
                mode === m ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="size-4" /> {label}
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="grid gap-3">
        {mode === 'note' ? <NoteFixes job={job} /> : <TimelineEditor job={job} onDirtyChange={onDirty} />}
      </CardContent>
    </Card>
  )
}

/** The user writes what is wrong, the LLM proposes fixes, the user ticks the right ones and
 * re-renders. Applied fixes stay with the edit and can be taken out again. */
function NoteFixes({ job }: { job: Job }) {
  const qc = useQueryClient()
  const key = ['job-fixes', job.id]
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => api.get<FixState>(`/api/jobs/${job.id}/fixes`),
    // the note is read on the server; keep asking until its fixes are there
    refetchInterval: (q) => (q.state.data?.reading?.state === 'reading' ? 1500 : false),
  })
  // the draft survives switching tabs (this card is unmounted) and reloads
  const draftKey = `redo-note-${job.id}`
  const [note, setNoteState] = useState(() => sessionStorage.getItem(draftKey) || '')
  const setNote = (v: string) => {
    if (v) sessionStorage.setItem(draftKey, v)
    else sessionStorage.removeItem(draftKey)
    setNoteState(v)
  }
  const reading = data?.reading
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
    mutationFn: (text: string) => api.post<FixState>(`/api/jobs/${job.id}/fixes/propose`, { note: text }),
    onSuccess: set,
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
    <>
      {reading?.state === 'reading' && <Reading note={reading.note} started={reading.started} />}
      {reading?.state === 'failed' && (
        <div className="grid gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <p className="flex items-center gap-2 font-medium text-amber-300">
            <AlertTriangle className="size-4" /> Couldn't read the note
          </p>
          <p className="text-xs text-muted-foreground">{reading.error}</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={propose.isPending || busy} onClick={() => propose.mutate(reading.note)}>
              Try again
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setNote(reading.note)
                discard.mutate()
              }}
            >
              Change the note
            </Button>
          </div>
        </div>
      )}
      {!proposal && !reading && (
        <>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder={'Describe it with the time or the words, e.g. "0:12 masih ada \'jadi gini\', buang aja", "kata serumnya di 0:31 kepotong", "caption 0:20 harusnya serumnya", "hook-nya gak usah"'}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!note.trim() || propose.isPending || busy} onClick={() => propose.mutate(note.trim())}>
              {propose.isPending && <Loader2 className="animate-spin" />}
              Find fixes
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
    </>
  )
}

/** Live status while the server reads the note (survives tab switches and reloads). */
function Reading({ note, started }: { note: string; started: number }) {
  const now = useNow()
  const sec = Math.max(0, now - started)
  return (
    <div className="grid gap-2 rounded-md border border-primary/40 bg-primary/5 p-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <Loader2 className="size-4 animate-spin text-primary" /> Reading your note… <span className="font-mono text-xs text-muted-foreground">{fmtSec(sec)}</span>
      </p>
      <p className="text-xs text-muted-foreground">
        Your note: <span className="text-foreground">“{note}”</span>
      </p>
      <p className="text-xs text-muted-foreground">
        The local AI is matching your note to the words and times of this video, then the fixes are checked against the cut. It usually
        takes 20–60 seconds; longer while other edits in the queue use the AI. You can leave this page — the fixes wait here.
      </p>
    </div>
  )
}
