import assert from 'node:assert/strict'
import { test } from 'node:test'
import { effectiveLinkView, filterLinkList, jobsOfLink, linksByJob, newestVideos, savedLinkView } from './linkList.ts'
import type { LinkVideo, ProductLink } from './api.ts'

const vid = (job_id: string, platform = 'shopee') => ({ job_id, platform }) as unknown as LinkVideo
const link = (id: string, active: boolean, posts?: number, platform = 'shopee') =>
  ({ id, active, posts, platform }) as unknown as ProductLink

const twelve = [
  vid('j1'), vid('j2'), vid('j3'), vid('j3', 'tiktok'), vid('j4'), vid('j5'), vid('j6'),
  vid('j7'), vid('j8'), vid('j9'), vid('j10'), vid('j11'),
]

test('phones always get cards', () => {
  assert.equal(effectiveLinkView('table', true), 'cards')
  assert.equal(effectiveLinkView('table', false), 'table')
  assert.equal(effectiveLinkView('cards', false), 'cards')
})

test('saved view defaults to cards without storage', () => {
  assert.equal(savedLinkView(), 'cards')
})

test('newestVideos keeps one per job and shows 8', () => {
  const r = newestVideos(twelve)
  assert.equal(r.total, 11)
  assert.equal(r.shown.length, 8)
  assert.equal(r.shown[0], twelve[0])
  assert.equal(new Set(r.shown.map((x) => x.job_id)).size, 8)
})

test('jobsOfLink is the distinct job ids', () => {
  assert.equal(jobsOfLink(twelve).size, 11)
})

test('never chip keeps active links with no posts', () => {
  const links = [link('a', true, 2), link('b', false, 0), link('c', true, 0), link('d', true)]
  assert.deepEqual(filterLinkList(links, 'never').map((l) => l.id), ['c', 'd'])
  assert.equal(filterLinkList(links, 'all').length, 4)
  assert.deepEqual(filterLinkList([link('s', true, 1, 'shopee'), link('t', true, 1, 'tiktok')], 'tiktok').map((l) => l.id), ['t'])
})

test('linksByJob: each video lists the links it was posted with, once each, in link order', () => {
  const a = link('L1', true)
  const b = link('L2', true)
  const m = linksByJob([a, b], [[vid('J1'), vid('J2'), vid('J1', 'tiktok')], [vid('J2')]])
  assert.deepEqual(m.get('J1')?.map((l) => l.id), ['L1'])
  assert.deepEqual(m.get('J2')?.map((l) => l.id), ['L1', 'L2'])
  assert.equal(m.get('J3'), undefined)
})

test('linksByJob: a link whose videos have not loaded yet is skipped', () => {
  const m = linksByJob([link('L1', true), link('L2', true)], [undefined, [vid('J9')]])
  assert.deepEqual(m.get('J9')?.map((l) => l.id), ['L2'])
})
