/** Files above this are not fetched into memory for the share sheet; the plain download is used instead. */
export const SHARE_MAX_BYTES = 100 * 1024 * 1024

export function isIOS(nav: { userAgent: string; platform?: string; maxTouchPoints?: number }): boolean {
  if (/iPhone|iPad|iPod/.test(nav.userAgent)) return true
  return nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1 // iPadOS reports as a Mac
}

/** True on iOS when the browser can share a video file (needs a secure context: plain http has no canShare). */
export function canShareVideo(nav: Navigator): boolean {
  if (!isIOS(nav) || typeof nav.canShare !== 'function') return false
  return nav.canShare({ files: [new File([''], 'a.mp4', { type: 'video/mp4' })] })
}

/** Reads the video into a File, reporting whole percents. 'too_big' when Content-Length says it is over the limit. */
export async function fetchVideoFile(
  url: string,
  name: string,
  onProgress: (pct: number) => void,
  fetchFn: typeof fetch = fetch,
): Promise<File | 'too_big'> {
  const res = await fetchFn(url)
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
  const total = Number(res.headers.get('content-length')) || 0
  const reader = res.body.getReader()
  if (total > SHARE_MAX_BYTES) {
    await reader.cancel()
    return 'too_big'
  }
  const parts: Uint8Array<ArrayBuffer>[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value as Uint8Array<ArrayBuffer>)
    got += value.byteLength
    if (got > SHARE_MAX_BYTES) {
      await reader.cancel()
      return 'too_big'
    }
    if (total) onProgress(Math.min(100, Math.floor((got / total) * 100)))
  }
  return new File(parts, name, { type: 'video/mp4' })
}

/** 'blocked' = the browser wants a fresh tap (the share was not started from one); 'closed' = the user dismissed the sheet. */
export async function shareFile(nav: Navigator, file: File): Promise<'shared' | 'blocked' | 'closed'> {
  try {
    await nav.share({ files: [file] })
    return 'shared'
  } catch (e) {
    const n = (e as { name?: string }).name
    if (n === 'NotAllowedError') return 'blocked'
    if (n === 'AbortError') return 'closed'
    throw e
  }
}
