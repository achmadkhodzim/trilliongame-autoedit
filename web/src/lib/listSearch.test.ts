import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { UploadVideo } from './api.ts'
import { rangeFor } from './dateRange.ts'
import { filterUploads, matchesSearch } from './listSearch.ts'

const NOW = new Date(2026, 11, 6, 15, 30).getTime() / 1000
const at = (d: number, h = 12) => new Date(2026, 11, d, h).getTime() / 1000

test('matchesSearch: every word must hit some field, case-insensitive', () => {
  const f = ['take', 'V0012', 'Vest', null, 'Akun 1']
  assert.equal(matchesSearch(f, 'v0012'), true)
  assert.equal(matchesSearch(f, '  VEST  '), true)
  assert.equal(matchesSearch(f, 'akun vest'), true)
  assert.equal(matchesSearch(f, 'celana'), false)
  assert.equal(matchesSearch(f, 'vest celana'), false)
  assert.equal(matchesSearch(f, ''), true)
})

const V = (id: string, ready_at: number | null): UploadVideo =>
  ({ id, video_id: id.toUpperCase(), video_name: `${id}.mp4`, product_name: 'Vest', account_name: 'Akun 1', cover: null, ready_at }) as UploadVideo

test('filterUploads: range keeps only videos ready inside it', () => {
  const vs = [V('a', at(5)), V('b', at(6)), V('c', null)]
  const today = rangeFor({ preset: 'today' }, NOW)
  assert.deepEqual(filterUploads(vs, '', today).map((v) => v.id), ['b'])
  assert.equal(filterUploads(vs, '', null).length, 3)
  assert.deepEqual(filterUploads(vs, 'a.mp4', null).map((v) => v.id), ['a'])
})
