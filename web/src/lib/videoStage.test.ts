import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inStage, postedVideos, postStats, stageCounts, videoStage } from './videoStage.ts'

const j = (status: string, ready: number | null, upload_state?: 'ready' | 'shopee' | 'tiktok' | 'both') => ({ status, ready, upload_state }) as never

test('a running or queued job is being edited', () => {
  assert.equal(videoStage(j('running', null)), 'editing')
  assert.equal(videoStage(j('queued', null)), 'editing')
})

test('a finished job waits for review, then is ready, then posted', () => {
  assert.equal(videoStage(j('done', null, 'ready')), 'review')
  assert.equal(videoStage(j('done', 123, 'ready')), 'ready')
  assert.equal(videoStage(j('done', 123, 'shopee')), 'posted')
})

test('posted without ever being marked ready still counts as posted', () => {
  assert.equal(videoStage(j('done', null, 'tiktok')), 'posted')
})

test('failed, canceled and needs-product jobs have no stage but count in all', () => {
  for (const s of ['failed', 'canceled', 'needs_product']) assert.equal(videoStage(j(s, null)), null)
  const c = stageCounts([j('failed', null), j('done', null, 'ready')])
  assert.deepEqual(c, { editing: 0, review: 1, ready: 0, posted: 0, all: 2 })
})

test('a stage tab keeps only its jobs; all keeps everything', () => {
  const rows = [j('done', 1, 'ready'), j('failed', null), j('done', 1, 'both')]
  assert.equal(inStage(rows, 'ready').length, 1)
  assert.equal(inStage(rows, 'all').length, 3)
})

test('post stats ignore posted state of a job that is not done (re-edit)', () => {
  const rows = [j('done', 1, 'both'), j('running', null, 'both')]
  assert.deepEqual(postStats(rows), { videos: 1, shopee: 1, tiktok: 1, toPost: 0 })
})

test('post stats count each platform and what is left to post', () => {
  const rows = [j('done', 1, 'both'), j('done', 1, 'shopee'), j('done', 1, 'ready'), j('done', null, 'ready'), j('running', null)]
  assert.deepEqual(postStats(rows), { videos: 4, shopee: 2, tiktok: 1, toPost: 1 })
})

test('posted video links: Shopee first, skips not-OK reports and empty links', () => {
  const r = (video_url: string, ok = true) => ({ video_url, ok }) as never
  assert.deepEqual(postedVideos({ tiktok: r('https://vt.tiktok.com/a'), shopee: r('https://id.shp.ee/b') }), [
    { platform: 'shopee', url: 'https://id.shp.ee/b' },
    { platform: 'tiktok', url: 'https://vt.tiktok.com/a' },
  ])
  assert.deepEqual(postedVideos({ tiktok: r('', false), shopee: r('  ') }), [])
  assert.deepEqual(postedVideos(undefined), [])
})
