import { useCallback, useEffect, useRef } from 'react'
import { useBlocker } from 'react-router-dom'
import { msgs } from './i18n.ts'

/** While `dirty`, leaving the page asks first: in-app navigation (links, Back, the browser's
 * back button) with a confirm, a reload or tab close with the browser's own prompt.
 * `allowLeave()` lets the next navigation through (after a save, the edits are not lost). */
export function useUnsavedGuard(dirty: boolean): { allowLeave: () => void } {
  const allowed = useRef(false)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !allowed.current && nextLocation.pathname !== currentLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (confirm(msgs().timeline.discardAsk)) blocker.proceed()
    else blocker.reset()
  }, [blocker])
  useEffect(() => {
    if (!dirty) return
    const h = (e: BeforeUnloadEvent) => {
      if (allowed.current) return
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty])
  const allowLeave = useCallback(() => {
    allowed.current = true
  }, [])
  return { allowLeave }
}
