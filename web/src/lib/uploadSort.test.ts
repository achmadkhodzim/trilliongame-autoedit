import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstDir, postedAt, sortUploads } from './uploadSort.ts'

type P = { reported_at: number }
const V = (id: string, o: { ready_at?: number | null; state?: 'ready' | 'shopee' | 'tiktok' | 'both'; product_name?: string | null; video_name?: string; video_id?: string | null; posts?: { shopee?: P; tiktok?: P } } = {}) => ({
  id,
  ready_at: o.ready_at ?? null,
  state: o.state ?? 'ready',
  product_name: o.product_name ?? null,
  video_name: o.video_name ?? `${id}.mov`,
  video_id: o.video_id ?? null,
  posts: o.posts ?? {},
})
const ids = (rows: { id: string }[]) => rows.map((r) => r.id)

test('postedAt: the newest report of the video, or null', () => {
  assert.equal(postedAt(V('a')), null)
  assert.equal(postedAt(V('a', { posts: { shopee: { reported_at: 5 }, tiktok: { reported_at: 9 } } })), 9)
})

test('posted date: newest first, videos not posted always last', () => {
  const rows = [V('none'), V('old', { posts: { shopee: { reported_at: 1 } } }), V('new', { posts: { tiktok: { reported_at: 7 } } })]
  assert.deepEqual(ids(sortUploads(rows, 'posted', 'desc')), ['new', 'old', 'none'])
  assert.deepEqual(ids(sortUploads(rows, 'posted', 'asc')), ['old', 'new', 'none'])
})

test('ready date: missing dates go last in both directions', () => {
  const rows = [V('x'), V('b', { ready_at: 2 }), V('a', { ready_at: 1 })]
  assert.deepEqual(ids(sortUploads(rows, 'ready', 'desc')), ['b', 'a', 'x'])
  assert.deepEqual(ids(sortUploads(rows, 'ready', 'asc')), ['a', 'b', 'x'])
})

test('state: not posted, Shopee only, TikTok only, both', () => {
  const rows = [V('both', { state: 'both' }), V('tt', { state: 'tiktok' }), V('none'), V('sh', { state: 'shopee' })]
  assert.deepEqual(ids(sortUploads(rows, 'state', 'asc')), ['none', 'sh', 'tt', 'both'])
  assert.deepEqual(ids(sortUploads(rows, 'state', 'desc')), ['both', 'tt', 'sh', 'none'])
})

test('product: by name ignoring case, videos without a product last', () => {
  const rows = [V('n'), V('z', { product_name: 'vaseline' }), V('a', { product_name: 'Alpha' })]
  assert.deepEqual(ids(sortUploads(rows, 'product', 'asc')), ['a', 'z', 'n'])
  assert.deepEqual(ids(sortUploads(rows, 'product', 'desc')), ['z', 'a', 'n'])
})

test('file name and video id sort by their numbers, not as plain text', () => {
  const rows = [V('a', { video_name: 'IMG_100.MOV', video_id: 'V0100' }), V('b', { video_name: 'IMG_99.MOV', video_id: 'V0099' }), V('c', { video_name: 'IMG_7.MOV' })]
  assert.deepEqual(ids(sortUploads(rows, 'file', 'asc')), ['c', 'b', 'a'])
  assert.deepEqual(ids(sortUploads(rows, 'video_id', 'asc')), ['b', 'a', 'c'])
})

test('ties keep the server order, and the input is not changed', () => {
  const rows = [V('1', { ready_at: 3 }), V('2', { ready_at: 3 }), V('3', { ready_at: 3 })]
  assert.deepEqual(ids(sortUploads(rows, 'ready', 'desc')), ['1', '2', '3'])
  sortUploads(rows, 'file', 'desc')
  assert.deepEqual(ids(rows), ['1', '2', '3'])
})

test('firstDir: dates start newest first, everything else A to Z', () => {
  assert.equal(firstDir('posted'), 'desc')
  assert.equal(firstDir('ready'), 'desc')
  assert.equal(firstDir('product'), 'asc')
  assert.equal(firstDir('state'), 'asc')
})
