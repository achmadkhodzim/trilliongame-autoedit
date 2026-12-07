// "New take" tracking: raw videos in input/ that were not there when the Dashboard was last seen.
// Tracked by file name, not mtime: a take copied from a phone or SD card keeps its old mtime.
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { inputsQuery, useActiveAccount } from '@/lib/activeAccount'
import { api, type InputVideo } from '@/lib/api'
import { newTakes } from '@/lib/dashboard'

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
  const [active] = useActiveAccount()
  const { key, url } = inputsQuery(active)
  return useQuery({ queryKey: key, queryFn: () => api.get<InputVideo[]>(url), refetchInterval: 15000, enabled })
}

/** For the app shell's Dashboard badge: takes waiting to be edited that are new since the Dashboard
 *  was last seen. The backend rings the bell when a take arrives (also with no tab open). */
export function useNewTakeCount(enabled = true): number {
  const { data } = useInputs(enabled)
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
    if (data && readSeen() == null) markSeen(data.map((v) => v.name)) // first visit ever: start counting from now
  }, [data])
  return newTakes(data || [], seen).fresh.length
}
