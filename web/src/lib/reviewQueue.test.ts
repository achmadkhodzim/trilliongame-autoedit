import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewNeighbours } from './reviewQueue.ts'

const q = (id: string, created: number, extra: object = {}) => ({ id, created, status: 'done', ready: null, has_output: true, ...extra })

test('prev and next are the queued videos either side, by age', () => {
  const all = [q('a', 1), q('b', 2), q('c', 3)]
  const r = reviewNeighbours(all, all[1])
  assert.equal(r.prev?.id, 'a')
  assert.equal(r.next?.id, 'c')
  assert.equal(r.left, 2)
})

test('ready, unfinished and file-less videos are not in the queue', () => {
  const all = [q('a', 1, { ready: 5 }), q('b', 2, { status: 'running' }), q('c', 3, { has_output: false }), q('d', 4)]
  assert.equal(reviewNeighbours(all, { id: 'x', created: 0 }).left, 1)
})

test('after the newest, next wraps to the oldest and prev stays', () => {
  const all = [q('a', 1), q('b', 2)]
  const r = reviewNeighbours(all, all[1])
  assert.equal(r.next?.id, 'a')
  assert.equal(r.prev?.id, 'a')
})

test('alone in the queue: nothing either side, none left', () => {
  const all = [q('a', 1)]
  assert.deepEqual(reviewNeighbours(all, all[0]), { prev: undefined, next: undefined, left: 0 })
})

test('from the Edit list: prev and next follow the list as shown, not age', () => {
  // the list shows product groups, newest first: c, b (product X), then d, a (product Y)
  const all = [q('a', 1), q('b', 2), q('c', 3), q('d', 4)]
  const list = { filter: 'review' as const, ids: ['c', 'b', 'd', 'a'] }
  const r = reviewNeighbours(all, all[2], list)
  assert.equal(r.prev, undefined)
  assert.equal(r.next?.id, 'b')
  assert.equal(reviewNeighbours(all, all[1], list).next?.id, 'd')
  assert.equal(reviewNeighbours(all, all[3], list).prev?.id, 'b')
  assert.equal(reviewNeighbours(all, all[0], list).next?.id, 'c', 'past the end wraps to the top')
})

test('from the Edit list: only that tab\'s videos, so Siap diupload walks the ready ones', () => {
  const all = [q('a', 1, { ready: 5 }), q('b', 2), q('c', 3, { ready: 6 }), q('d', 4, { ready: 7 })]
  const list = { filter: 'ready' as const, ids: ['d', 'c', 'a'] }
  const r = reviewNeighbours(all, all[2], list)
  assert.equal(r.prev?.id, 'd')
  assert.equal(r.next?.id, 'a')
  assert.equal(r.left, 2)
})

test('from the Edit list: a video that left the tab drops out but keeps its place', () => {
  // b was just marked ready while walking Belum dicek
  const all = [q('a', 1), q('b', 2, { ready: 9 }), q('c', 3)]
  const r = reviewNeighbours(all, all[1], { filter: 'review', ids: ['c', 'b', 'a'] })
  assert.equal(r.prev?.id, 'c')
  assert.equal(r.next?.id, 'a')
  assert.equal(r.left, 2)
})
