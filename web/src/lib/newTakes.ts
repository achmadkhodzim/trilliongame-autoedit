// "New take" tracking: raw videos in input/ that were not there when the Dashboard was last seen.
// Tracked by file name, not mtime: a take copied from a phone or SD card keeps its old mtime.
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, type InputVideo } from '@/lib/api'
import { newTakes } from '@/lib/dashboard'
import { msgs } from '@/lib/i18n'

const SEEN_KEY = 'dash.seenNames'
const SEEN_EVENT = 'dash-seen'

/** Input file names present when the Dashboard was last seen, or null on the very first visit. */
export function readSeen(): Set<string> | null {
  try {
    const v = localStorage.getItem(SEEN_KEY)
    return v ? new Set(JSON.parse(v) as string[]) : null
  } catch {
    return null
  }
}

export function markSeen(names: string[]): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(names))
  } catch {
    // private mode: badges just never clear
  }
  window.dispatchEvent(new Event(SEEN_EVENT))
}

export function useInputs(enabled = true) {
  return useQuery({ queryKey: ['inputs'], queryFn: () => api.get<InputVideo[]>('/api/inputs'), refetchInterval: 15000, enabled })
}

/** For the app shell: toasts when a take appears while the app is open (not on `quiet` pages,
 *  e.g. New edit or Files, where the user uploads them), returns the count for the nav badge. */
export function useNewTakeAlerts(quiet: boolean, onOpen: () => void, enabled = true): number {
  const { data } = useInputs(enabled)
  const known = useRef<Set<string> | null>(null)
  const [seen, setSeen] = useState(readSeen)
  useEffect(() => {
    const on = () => setSeen(readSeen())
    const onStorage = (e: StorageEvent) => e.key === SEEN_KEY && on() // another tab saw the Dashboard
    window.addEventListener(SEEN_EVENT, on)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(SEEN_EVENT, on)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  useEffect(() => {
    if (!data) return
    if (readSeen() == null) markSeen(data.map((v) => v.name)) // first visit ever: start counting from now
    const prev = known.current
    known.current = new Set(data.map((v) => v.name))
    if (!prev || quiet) return
    const added = data.filter((v) => v.jobs === 0 && !prev.has(v.name))
    const t = msgs().shell.alerts
    if (added.length)
      toast(added.length === 1 ? t.newTake(added[0].name) : t.newTakes(added.length), {
        action: { label: t.show, onClick: onOpen },
      })
    // onOpen is a fresh closure each render; the toast only needs the latest one
  }, [data, quiet]) // eslint-disable-line react-hooks/exhaustive-deps
  return newTakes(data || [], seen).fresh.length
}
