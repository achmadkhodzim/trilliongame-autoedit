import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterReport, countStates, inTab, isStateTab } from './uploadState.ts'

test('a first report puts the video on that platform', () => {
  assert.equal(afterReport('ready', 'shopee'), 'shopee')
  assert.equal(afterReport('ready', 'tiktok'), 'tiktok')
})

test('a report on the other platform makes it posted on both', () => {
  assert.equal(afterReport('shopee', 'tiktok'), 'both')
  assert.equal(afterReport('tiktok', 'shopee'), 'both')
})

test('editing a report it already has changes nothing', () => {
  assert.equal(afterReport('shopee', 'shopee'), 'shopee')
  assert.equal(afterReport('both', 'tiktok'), 'both')
})

test('counts every state and the total', () => {
  const rows = [{ state: 'ready' }, { state: 'ready' }, { state: 'shopee' }, { state: 'both' }] as const
  assert.deepEqual(countStates([...rows]), { ready: 2, shopee: 1, tiktok: 0, both: 1, all: 4 })
})

test('an empty list counts zero everywhere', () => {
  assert.deepEqual(countStates([]), { ready: 0, shopee: 0, tiktok: 0, both: 0, all: 0 })
})

test('a tab keeps only its state; all keeps everything in order', () => {
  const rows = [{ id: 'a', state: 'ready' as const }, { id: 'b', state: 'tiktok' as const }, { id: 'c', state: 'ready' as const }]
  assert.deepEqual(inTab(rows, 'ready').map((r) => r.id), ['a', 'c'])
  assert.deepEqual(inTab(rows, 'all').map((r) => r.id), ['a', 'b', 'c'])
})

test('only the five tab names are tabs', () => {
  assert.equal(isStateTab('both'), true)
  assert.equal(isStateTab('all'), true)
  assert.equal(isStateTab('posted'), false)
})
