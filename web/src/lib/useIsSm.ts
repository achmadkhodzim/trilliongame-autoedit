import { useSyncExternalStore } from 'react'

const QUERY = '(min-width: 640px)'

function subscribe(cb: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {}
  const mq = window.matchMedia(QUERY)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}

const snapshot = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(QUERY).matches

/** True from the sm breakpoint (640px) up; false on phones and when there is no window. */
export function useIsSm(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => true)
}
