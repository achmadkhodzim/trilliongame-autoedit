// Pop-ups when a background task finishes (an edit, a redo note, a product import, a cover
// title): polls the server's /api/events feed, shows an in-app toast, and a system
// notification too when the tab is in the background and the user turned those on.
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { msgs } from '@/lib/i18n'
import { eventText } from '@/lib/serverText'

export interface TaskEvent {
  id: number
  t: number
  level: 'success' | 'error' | 'warning' | 'info'
  title: string // English; the dashboard words it from kind + params (eventText)
  body: string
  link: string | null
  kind?: string | null
  params?: Record<string, unknown> | null
}

interface Feed {
  last: number
  events: TaskEvent[]
}

const PREF = 'notify.system' // '1' = also show system notifications
const ASKED = 'notify.asked'
const POLL_MS = 3000

/** System notifications need a secure page: http://localhost on this PC, not a LAN address. */
export const systemSupported = () => typeof Notification !== 'undefined' && window.isSecureContext

export function systemEnabled(): boolean {
  return systemSupported() && Notification.permission === 'granted' && localStorage.getItem(PREF) === '1'
}

/** Ask the browser (must run from a click). Returns whether they are on now. */
export async function enableSystem(): Promise<boolean> {
  if (!systemSupported()) return false
  localStorage.setItem(ASKED, '1')
  const perm = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
  if (perm === 'granted') localStorage.setItem(PREF, '1')
  window.dispatchEvent(new Event(PREF))
  return perm === 'granted'
}

export function disableSystem(): void {
  localStorage.setItem(PREF, '0')
  window.dispatchEvent(new Event(PREF))
}

/** Re-renders when the system-notification setting changes (Settings card). */
export function useSystemEnabled(): boolean {
  const [on, setOn] = useState(systemEnabled)
  useEffect(() => {
    const upd = () => setOn(systemEnabled())
    window.addEventListener(PREF, upd)
    return () => window.removeEventListener(PREF, upd)
  }, [])
  return on
}

function show(e: TaskEvent, open: (link: string) => void) {
  const { title, body } = eventText(e)
  const opts = {
    description: body || undefined,
    duration: e.level === 'error' || e.level === 'warning' ? 15000 : 8000,
    action: e.link ? { label: msgs().shell.alerts.open, onClick: () => open(e.link!) } : undefined,
  }
  const fn = e.level === 'info' ? toast : toast[e.level]
  fn(title, opts)
  if (document.visibilityState === 'visible' && document.hasFocus()) return
  if (!systemEnabled()) return
  try {
    const n = new Notification(title, { body, tag: `autoedit-${e.id}`, icon: '/pwa-192.png' })
    n.onclick = () => {
      window.focus()
      if (e.link) open(e.link)
      n.close()
    }
  } catch {
    // some browsers only allow notifications from a service worker; the toast is still there
  }
}

/** For the app shell: watch the feed for as long as the app is open. */
export function useTaskAlerts(open: (link: string) => void, enabled = true): void {
  const qc = useQueryClient()
  const last = useRef<number | null>(null)
  const openRef = useRef(open)
  openRef.current = open

  useEffect(() => {
    if (!enabled) return
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      try {
        const q = last.current != null ? `?after=${last.current}` : ''
        const f = await api.get<Feed>(`/api/events${q}`)
        if (stop) return
        last.current = f.last
        if (f.events.length) {
          f.events.slice(-5).forEach((e) => show(e, (l) => openRef.current(l)))
          qc.invalidateQueries() // lists and job pages catch up right away
        }
      } catch {
        // server restarting: try again next tick
      }
      if (!stop) timer = setTimeout(tick, POLL_MS)
    }
    tick()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [qc, enabled])

  // Once: offer background notifications (only where the browser allows them).
  useEffect(() => {
    if (!enabled || !systemSupported() || Notification.permission !== 'default' || localStorage.getItem(ASKED)) return
    const t = setTimeout(() => {
      localStorage.setItem(ASKED, '1') // asked once; Settings has the switch after that
      const t = msgs()
      toast(t.shell.alerts.askTitle, {
        description: t.shell.alerts.askBody,
        duration: 20000,
        action: { label: t.common.turnOn, onClick: () => void enableSystem() },
      })
    }, 1500)
    return () => clearTimeout(t)
  }, [enabled])
}
