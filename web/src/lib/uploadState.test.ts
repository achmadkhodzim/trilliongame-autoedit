import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterReport } from './uploadState.ts'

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
