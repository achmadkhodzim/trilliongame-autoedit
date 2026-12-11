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
