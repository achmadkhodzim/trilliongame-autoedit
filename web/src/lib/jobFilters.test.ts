import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Job } from './api.ts'
import { filterFromUrl, groupByProduct, jobMatches, jobsQuery, tabCounts } from './jobFilters.ts'

const J = (status: string, ready = false) => ({ id: status + ready, status, ready }) as unknown as Job
const jobs = [J('running'), J('queued'), J('done'), J('done', true), J('failed'), J('canceled'), J('needs_product')]

test('tabCounts', () => {
  assert.deepEqual(tabCounts(jobs), { all: 7, active: 2, review: 1, ready: 1, done: 2, failed: 3 })
})

test('jobMatches', () => {
  assert.equal(jobMatches(J('queued'), 'active'), true)
  assert.equal(jobMatches(J('done', true), 'review'), false)
  assert.equal(jobMatches(J('canceled'), 'failed'), true)
})

test('jobsQuery', () => {
  assert.deepEqual(jobsQuery(null, null, ' '), { key: ['jobs'], url: '/api/jobs' })
  assert.deepEqual(jobsQuery('P1', null, '').key, ['jobs', { product: 'P1' }])
  const q = jobsQuery('P1', { from: 10, to: 20 }, 'vest')
  for (const s of ['product=P1', 'since=10', 'until=20', 'q=vest']) assert.ok(q.url.includes(s), s)
  assert.deepEqual(jobsQuery(null, { from: 10, to: 20 }, '').key, ['jobs', { product: null, since: 10, until: 20, q: '' }])
})

test('jobsQuery with an account', () => {
  const plain = jobsQuery(null, null, '', 'A1')
  assert.ok(plain.url.includes('account=A1'))
  assert.ok(JSON.stringify(plain.key).includes('A1'))
  const full = jobsQuery('P1', { from: 10, to: 20 }, 'vest', 'none')
  assert.ok(full.url.includes('account=none') && full.url.includes('product=P1'))
  assert.ok(JSON.stringify(full.key).includes('none'))
  assert.ok(JSON.stringify(jobsQuery('P1', null, '', 'A1').key).includes('A1'))
  assert.deepEqual(jobsQuery(null, null, '', null), { key: ['jobs'], url: '/api/jobs' })
})

test('review leaves out videos that were posted without being marked ready', () => {
  const posted = { ...J('done'), upload_state: 'shopee' } as unknown as Job
  const unposted = { ...J('done'), upload_state: 'ready' } as unknown as Job
  assert.equal(jobMatches(posted, 'review'), false)
  assert.equal(jobMatches(unposted, 'review'), true)
})

test('filterFromUrl keeps every tab, maps the old "attention" link, and falls back to all', () => {
  assert.equal(filterFromUrl('review'), 'review')
  assert.equal(filterFromUrl('failed'), 'failed')
  assert.equal(filterFromUrl('attention'), 'failed')
  assert.equal(filterFromUrl(null), 'all')
  assert.equal(filterFromUrl('nope'), 'all')
})

test('groupByProduct keeps the list order and puts edits with no product last', () => {
  const P = (id: string, product_id: string | null, product_name: string | null = null) =>
    ({ id, product_id, product_name }) as unknown as Job
  const groups = groupByProduct([P('1', 'a', 'Parfum A'), P('2', null), P('3', 'b', 'Serum B'), P('4', 'a', 'Parfum A')])
  assert.deepEqual(
    groups.map((g) => [g.id, g.name, g.jobs.map((j) => j.id)]),
    [
      ['a', 'Parfum A', ['1', '4']],
      ['b', 'Serum B', ['3']],
      [null, null, ['2']],
    ],
  )
})
