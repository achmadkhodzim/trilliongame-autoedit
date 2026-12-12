import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canShareVideo, fetchVideoFile, isIOS, SHARE_MAX_BYTES, shareFile } from './saveVideo.ts'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'

test('isIOS', () => {
  assert.equal(isIOS({ userAgent: IPHONE }), true)
  assert.equal(isIOS({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 5 }), true)
  assert.equal(isIOS({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 0 }), false)
  assert.equal(isIOS({ userAgent: 'Mozilla/5.0 (Linux; Android 14)' }), false)
  assert.equal(isIOS({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }), false)
})

test('canShareVideo is false without navigator.share (plain http)', () => {
  assert.equal(canShareVideo({ userAgent: IPHONE } as unknown as Navigator), false)
})

test('canShareVideo needs iOS and a canShare that accepts files', () => {
  const yes = (() => true) as unknown
  assert.equal(canShareVideo({ userAgent: IPHONE, canShare: yes } as unknown as Navigator), true)
  assert.equal(canShareVideo({ userAgent: 'Windows', canShare: yes } as unknown as Navigator), false)
  assert.equal(canShareVideo({ userAgent: IPHONE, canShare: () => false } as unknown as Navigator), false)
})

function fakeFetch(chunks: number[], contentLength: number | null, ok = true) {
  const state = { cancelled: false }
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const n of chunks) c.enqueue(new Uint8Array(n))
      c.close()
    },
    cancel() {
      state.cancelled = true
    },
  })
  const headers: Record<string, string> = contentLength === null ? {} : { 'content-length': String(contentLength) }
  const fn = (async () => new Response(body, { status: ok ? 200 : 404, headers })) as unknown as typeof fetch
  return { fn, state }
}

test('fetchVideoFile reports progress and returns a named mp4 File', async () => {
  const { fn } = fakeFetch([5, 5], 10)
  const seen: number[] = []
  const file = await fetchVideoFile('/x', 'cover.mp4', (p) => seen.push(p), fn)
  assert.deepEqual(seen, [50, 100])
  assert.ok(file instanceof File)
  assert.equal(file.name, 'cover.mp4')
  assert.equal(file.type, 'video/mp4')
  assert.equal(file.size, 10)
})

test('fetchVideoFile keeps a 112.7 MB video for the share sheet (Save to Photos)', async () => {
  const { fn } = fakeFetch([5], 112_675_973)
  assert.ok((await fetchVideoFile('/x', 'a.mp4', () => {}, fn)) instanceof File)
})

test('fetchVideoFile refuses files over 300 MB', async () => {
  const { fn, state } = fakeFetch([5], SHARE_MAX_BYTES + 1)
  assert.equal(await fetchVideoFile('/x', 'a.mp4', () => {}, fn), 'too_big')
  assert.equal(state.cancelled, true)
})

test('fetchVideoFile refuses over 300 MB without Content-Length', async () => {
  const { fn } = fakeFetch([SHARE_MAX_BYTES, 1], null)
  assert.equal(await fetchVideoFile('/x', 'a.mp4', () => {}, fn), 'too_big')
})

test('fetchVideoFile throws on a non-OK status', async () => {
  const { fn } = fakeFetch([1], 1, false)
  await assert.rejects(fetchVideoFile('/x', 'a.mp4', () => {}, fn))
})

test('shareFile maps errors', async () => {
  const file = new File(['x'], 'a.mp4', { type: 'video/mp4' })
  const nav = (share: () => Promise<void>) => ({ share }) as unknown as Navigator
  assert.equal(await shareFile(nav(async () => {}), file), 'shared')
  assert.equal(await shareFile(nav(() => Promise.reject(new DOMException('x', 'NotAllowedError'))), file), 'blocked')
  assert.equal(await shareFile(nav(() => Promise.reject(new DOMException('x', 'AbortError'))), file), 'closed')
  await assert.rejects(shareFile(nav(() => Promise.reject(new Error('boom'))), file), /boom/)
})
