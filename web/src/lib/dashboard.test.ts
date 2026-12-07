import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { InputVideo, Job } from './api.ts'
import { newTakes, periodStats, perDay, perProduct } from './dashboard.ts'
import { rangeFor } from './dateRange.ts'

const NOW = new Date(2026, 11, 6, 15, 30).getTime() / 1000
const at = (m: number, d: number, h = 12) => new Date(2026, m, d, h).getTime() / 1000
const week = rangeFor({ preset: '7d' }, NOW) // 30 Nov .. 6 Dec
const today = rangeFor({ preset: 'today' }, NOW)

const J = (id: string, o: Partial<Job>): Job => ({ id, status: 'done', product_id: null, product_name: null, created: 0, updated: 0, started: null, finished: null, ...o }) as Job
const jobs = [
  J('a', { finished: at(11, 6), started: at(11, 6) - 100, stats: { duration_in: 100, duration_out: 60 } as Job['stats'], product_id: 'P1', product_name: 'Vest' }),
  J('b', { finished: at(11, 1), started: at(11, 1) - 300, product_id: 'P1', product_name: 'Vest' }),
  J('c', { finished: at(10, 20), product_id: 'P2', product_name: 'Serum' }), // before the range
  J('d', { status: 'failed', finished: at(11, 6) }),
  J('e', { status: 'running', finished: null }),
]

test('periodStats counts done edits finished in the range', () => {
  const s = periodStats(jobs, week)
  assert.equal(s.done, 2)
  assert.deepEqual([s.rawSec, s.finalSec, s.cutPct], [100, 60, 40])
  assert.equal(s.avgEditSec, 200)
  assert.equal(periodStats(jobs, today).done, 1)
})

test('perDay has one bucket per day of the range', () => {
  const d = perDay(jobs, week)
  assert.equal(d.length, 7)
  assert.deepEqual(d[6], { ...d[6], done: 1, failed: 1 })
  assert.equal(d[1].done, 1) // 1 Dec
  assert.equal(d.reduce((n, x) => n + x.done, 0), 2) // c is outside
})

test('perProduct counts only edits finished in the range', () => {
  assert.deepEqual(perProduct(jobs, week), [{ id: 'P1', name: 'Vest', n: 2 }])
  assert.deepEqual(perProduct(jobs, rangeFor({ preset: '30d' }, NOW)).map((r) => r.n), [2, 1])
})

const V = (name: string, o: Partial<InputVideo> = {}): InputVideo => ({
  name, account_id: null, account_name: null, size_mb: 1, modified: 0, arrived: 0, skipped: false, jobs: 0, ...o,
})

test('the to-edit queue: no job, not skipped, newest arrival first (not file time)', () => {
  const q = newTakes([
    V('old-phone.mov', { arrived: 300, modified: 1 }),
    V('edited.mp4', { arrived: 400, jobs: 1 }),
    V('skipped.mp4', { arrived: 500, skipped: true }),
    V('a.mp4', { arrived: 200, modified: 900 }),
  ], new Set(['a.mp4']))
  assert.deepEqual(q.unedited.map((v) => v.name), ['old-phone.mov', 'a.mp4'])
  assert.deepEqual(q.fresh.map((v) => v.name), ['old-phone.mov'])
})
test('first visit ever: nothing is marked new', () => {
  assert.deepEqual(newTakes([V('a.mp4')], null).fresh, [])
})
