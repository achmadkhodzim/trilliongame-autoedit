import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readVideoView, sortVideos } from './productVideos.ts'

const r = (id: string, posted: number | null, created: number, video_id: string | null, duration: number | null) => ({ id, posted, created, video_id, duration })
const rows = [r('a', 200, 1, 'V0009', 60), r('b', null, 3, 'V0010', null), r('c', 300, 2, null, 45)]
const ids = (x: { id: string }[]) => x.map((v) => v.id)

test('last uploaded first; never-posted videos go last either way', () => {
  assert.deepEqual(ids(sortVideos(rows, 'posted', 'desc')), ['c', 'a', 'b'])
  assert.deepEqual(ids(sortVideos(rows, 'posted', 'asc')), ['a', 'c', 'b'])
})

test('newest edit first, video ids in number order, length with blanks last', () => {
  assert.deepEqual(ids(sortVideos(rows, 'created', 'desc')), ['b', 'c', 'a'])
  assert.deepEqual(ids(sortVideos(rows, 'video_id', 'asc')), ['a', 'b', 'c'])
  assert.deepEqual(ids(sortVideos(rows, 'duration', 'desc')), ['a', 'c', 'b'])
})

test('the saved view falls back to cards', () => {
  assert.equal(readVideoView('table'), 'table')
  assert.equal(readVideoView('cards'), 'cards')
  assert.equal(readVideoView(null), 'cards')
  assert.equal(readVideoView('grid'), 'cards')
})
