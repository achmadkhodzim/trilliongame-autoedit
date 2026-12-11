import { useSyncExternalStore } from 'react'

const QUERY = '(min-width: 768px)'

function subscribe(cb: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {}
  const mq = window.matchMedia(QUERY)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}

const snapshot = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(QUERY).matches

/** True from the md breakpoint (768px) up; false on phones and when there is no window. */
export function useIsMd(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false)
}
