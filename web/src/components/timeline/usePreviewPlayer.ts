import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { playStep, type Range } from '@/lib/timeline'
import { inKeep } from './fmt'

/** Plays the preview copy as the edit: cut parts are jumped over while playing. Started (or
 * clicked) inside a cut part, the cut footage plays until the next kept part, so it can be
 * judged. Checked every presented frame (requestVideoFrameCallback), else every animation frame. */
export function usePreviewPlayer(keep: Range[], duration: number) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const keepRef = useRef(keep)
  useLayoutEffect(() => {
    keepRef.current = keep
  }, [keep])
  const cutMode = useRef(false)
  const atEnd = useRef(false) // stopped by the edit's end: the next play starts over
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [ready, setReady] = useState(false)

  // element events (the element can appear later than the hook: it waits for the preview)
  const [el, setEl] = useState<HTMLVideoElement | null>(null)
  const attach = useCallback((v: HTMLVideoElement | null) => {
    videoRef.current = v
    setEl(v)
    setReady(!!v && v.readyState >= 1)
  }, [])
  useEffect(() => {
    if (!el) return
    const onPlay = () => setPlaying(true)
    const onPause = () => setPlaying(false)
    const onTime = () => {
      if (el.paused) setTime(el.currentTime)
    }
    const onMeta = () => setReady(true)
    el.addEventListener('play', onPlay)
    el.addEventListener('pause', onPause)
    el.addEventListener('ended', onPause)
    el.addEventListener('seeked', onTime)
    el.addEventListener('timeupdate', onTime)
    el.addEventListener('loadedmetadata', onMeta)
    return () => {
      el.removeEventListener('play', onPlay)
      el.removeEventListener('pause', onPause)
      el.removeEventListener('ended', onPause)
      el.removeEventListener('seeked', onTime)
      el.removeEventListener('timeupdate', onTime)
      el.removeEventListener('loadedmetadata', onMeta)
    }
  }, [el])

  // the jump loop, only while playing
  useEffect(() => {
    const v = el
    if (!playing || !v) return
    let stopped = false
    let id = 0
    const vfc = typeof v.requestVideoFrameCallback === 'function'
    const step = () => {
      if (stopped) return
      const t = v.currentTime
      if (!v.paused && !v.seeking) {
        const st = playStep(keepRef.current, t, cutMode.current, duration)
        cutMode.current = st.inCutMode
        if (st.stop) {
          atEnd.current = true
          v.pause()
        } else if (st.seek != null) {
          v.currentTime = st.seek
        }
        setTime(st.seek ?? t)
      } else setTime(t)
      id = vfc ? v.requestVideoFrameCallback(step) : requestAnimationFrame(step)
    }
    step()
    return () => {
      stopped = true
      if (vfc) v.cancelVideoFrameCallback(id)
      else cancelAnimationFrame(id)
    }
  }, [playing, el, duration])

  const seek = useCallback((t: number) => {
    const v = videoRef.current
    const c = Math.min(Math.max(t, 0), duration)
    atEnd.current = false
    cutMode.current = !inKeep(keepRef.current, c) // clicked into a cut part: play it
    setTime(c)
    if (v) v.currentTime = c
  }, [duration])

  const play = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    const k = keepRef.current
    if (k.length && (atEnd.current || v.currentTime >= duration - 0.05)) v.currentTime = k[0][0]
    atEnd.current = false
    cutMode.current = !inKeep(k, v.currentTime)
    void v.play().catch(() => setPlaying(false))
  }, [duration])

  const pause = useCallback(() => videoRef.current?.pause(), [])
  const toggle = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) play()
    else pause()
  }, [play, pause])

  return { attach, playing, time, ready, seek, play, pause, toggle }
}
