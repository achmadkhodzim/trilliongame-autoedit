import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rangeFor } from './dateRange.ts'
import { uploadStats } from './uploadStats.ts'

const NOW = new Date(2026, 11, 6, 15, 30).getTime() / 1000
const at = (m: number, d: number) => new Date(2026, m, d, 12).getTime() / 1000
const week = rangeFor({ preset: '7d' }, NOW)

const P = (t: number, by: string) => ({ reported_at: t, reported_by_name: by })
const V = (id: string, o: Partial<{ ready: boolean; ready_at: number | null; state: 'ready' | 'shopee' | 'tiktok' | 'both'; account_name: string | null; posts: Record<string, ReturnType<typeof P>> }>) => ({
  id, ready: true, ready_at: null, state: 'ready' as const, account_name: 'Akun A', posts: {}, ...o,
})
const videos = [
  V('1', { ready_at: at(11, 6), state: 'both', posts: { shopee: P(at(11, 6), 'Rina'), tiktok: P(at(11, 5), 'Budi') } }),
  V('2', { ready_at: at(11, 2), state: 'shopee', account_name: 'Akun B', posts: { shopee: P(at(11, 6), 'Rina') } }),
  V('3', { ready_at: at(10, 1), state: 'tiktok', posts: { tiktok: P(at(10, 2), 'Budi') } }), // posted before the range
  V('4', { ready_at: at(11, 4) }),
  V('5', { ready_at: at(11, 4), account_name: null }),
  V('6', { ready: false, ready_at: null, state: 'shopee', posts: { shopee: P(at(11, 3), 'Rina') } }), // posted, then re-run
]

test('posts in the range per platform, and videos marked ready in it', () => {
  const s = uploadStats(videos, week)
  assert.deepEqual([s.shopee, s.tiktok, s.markedReady], [3, 1, 4])
})

test('still to post counts now: ready and not posted anywhere, or on one platform only', () => {
  const s = uploadStats(videos, week)
  assert.equal(s.notPosted, 2) // 4 and 5
  assert.equal(s.onePlatform, 2) // 2 and 3; 6 is no longer ready
})

test('posts per day of the range', () => {
  const d = uploadStats(videos, week).days
  assert.equal(d.length, 7)
  assert.deepEqual([d[6].shopee, d[6].tiktok], [2, 0])
  assert.deepEqual([d[5].shopee, d[5].tiktok], [0, 1])
  assert.deepEqual([d[3].shopee, d[3].tiktok], [1, 0])
})

test('per account and per uploader, most posts first', () => {
  const s = uploadStats(videos, week)
  assert.deepEqual(s.accounts, [
    { name: 'Akun A', shopee: 2, tiktok: 1 },
    { name: 'Akun B', shopee: 1, tiktok: 0 },
  ])
  assert.deepEqual(s.uploaders, [
    { name: 'Rina', shopee: 3, tiktok: 0 },
    { name: 'Budi', shopee: 0, tiktok: 1 },
  ])
})

test('a video without an account is grouped as No account', () => {
  const s = uploadStats([V('x', { account_name: null, posts: { tiktok: P(at(11, 6), 'Rina') } })], week)
  assert.deepEqual(s.accounts, [{ name: 'No account', shopee: 0, tiktok: 1 }])
  const id = uploadStats([V('x', { account_name: null, posts: { tiktok: P(at(11, 6), 'Rina') } })], week, 'Tanpa akun')
  assert.equal(id.accounts[0].name, 'Tanpa akun') // the caller's word, in the UI language
})

test('a "not OK for TikTok" report is not a TikTok post', () => {
  const no = { ...P(at(11, 6), 'Budi'), ok: false }
  const s = uploadStats([V('7', { ready_at: at(11, 6), state: 'tiktok', posts: { tiktok: no } })], week)
  assert.equal(s.tiktok, 0)
  assert.equal(s.days[6].tiktok, 0)
  assert.deepEqual(s.uploaders, [])
  assert.deepEqual(s.accounts, [])
})
