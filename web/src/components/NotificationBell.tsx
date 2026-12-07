// The bell in every page header: recent finished tasks, newest first, with an unread count.
// "Read" is per browser (localStorage): opening the list marks everything in it read.
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Bell, CheckCircle2, Info, XCircle } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, timeAgo } from '@/lib/api'
import { useLang, useT } from '@/lib/i18n'
import { eventText } from '@/lib/serverText'
import type { TaskEvent } from '@/lib/taskAlerts'
import { cn } from '@/lib/utils'

const READ = 'notify.read'
const READ_EVENT = 'notify-read'
const readId = () => Number(localStorage.getItem(READ) || 0)

const ICON = {
  success: <CheckCircle2 className="size-4 text-ok" />,
  error: <XCircle className="size-4 text-bad" />,
  warning: <AlertTriangle className="size-4 text-warn" />,
  info: <Info className="size-4 text-muted-foreground" />,
}

export function NotificationBell() {
  const t = useT().shell.bell
  const lang = useLang()
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const [read, setRead] = useState(readId)
  // new events invalidate every query (taskAlerts), so this refreshes as soon as one lands
  const { data = [] } = useQuery({
    queryKey: ['events-recent'],
    queryFn: () => api.get<TaskEvent[]>('/api/events/recent?limit=30'),
    refetchInterval: 30000,
  })
  useEffect(() => {
    const on = () => setRead(readId())
    const onStorage = (e: StorageEvent) => e.key === READ && on() // read in another tab
    window.addEventListener(READ_EVENT, on)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(READ_EVENT, on)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  const unread = data.filter((e) => e.id > read).length
  const markRead = () => {
    const top = data[0]?.id || 0
    if (top <= read) return
    localStorage.setItem(READ, String(top))
    window.dispatchEvent(new Event(READ_EVENT))
  }
  const onOpen = (v: boolean) => {
    setOpen(v)
    if (!v) markRead() // the "new" highlight stays while the list is open
  }

  return (
    <Popover.Root open={open} onOpenChange={onOpen}>
      <Popover.Trigger asChild>
        <button className="relative flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" aria-label={t.aria(unread)}>
          <Bell className="size-5" />
          {unread > 0 && (
            <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={8} className="z-50 w-[22rem] max-w-[calc(100vw-1rem)] rounded-lg border bg-popover text-popover-foreground shadow-m2">
          <div className="flex items-center justify-between border-b px-3 py-2">
            <p className="text-sm font-medium">{t.title}</p>
            {unread > 0 && (
              <button className="text-xs text-muted-foreground underline" onClick={markRead}>
                {t.markAllRead}
              </button>
            )}
          </div>
          <div className="max-h-[70vh] overflow-y-auto py-1">
            {data.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t.empty}</p>}
            {data.map((ev) => ({ ...ev, ...eventText(ev, lang) })).map((e) => (
              <button
                key={e.id}
                disabled={!e.link}
                onClick={() => {
                  if (!e.link) return
                  onOpen(false)
                  nav(e.link)
                }}
                className={cn('flex w-full items-start gap-2.5 px-3 py-2 text-left hover:bg-accent disabled:hover:bg-transparent', e.id > read && 'bg-primary/5')}
              >
                <span className="mt-0.5 shrink-0">{ICON[e.level] || ICON.info}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className={cn('truncate text-sm', e.id > read && 'font-semibold')}>{e.title}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{timeAgo(e.t)}</span>
                  </span>
                  {e.body && <span className="line-clamp-2 text-xs text-muted-foreground">{e.body}</span>}
                </span>
                {e.id > read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />}
              </button>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
