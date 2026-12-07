import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { UploadVideo } from './api.ts'
import { rangeFor } from './dateRange.ts'
import { filterUploads, matchesSearch, pickProducts, uploadProducts } from './listSearch.ts'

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
  ({ id, video_id: `V-${id}`, video_name: `${id}.mp4`, product_name: 'Vest', account_name: 'Akun 1', cover: null, ready_at }) as UploadVideo

test('filterUploads: range keeps only videos ready inside it', () => {
  const vs = [V('a', at(5)), V('b', at(6)), V('c', null)]
  const today = rangeFor({ preset: 'today' }, NOW)
  assert.deepEqual(filterUploads(vs, '', today).map((v) => v.id), ['b'])
  assert.equal(filterUploads(vs, '', null).length, 3)
  assert.deepEqual(filterUploads(vs, 'v-a', null).map((v) => v.id), ['a'])
})

test('product filter keeps that product only; the choices count videos, by name', () => {
  const P = (id: string, product_id: string | null, product_name: string | null) => ({ ...V(id, at(6)), product_id, product_name }) as UploadVideo
  const vs = [P('a', 'P2', 'Wardah'), P('b', 'P1', 'Azarine'), P('c', 'P2', 'Wardah'), P('d', null, null)]
  assert.deepEqual(filterUploads(vs, '', null, 'P2').map((v) => v.id), ['a', 'c'])
  assert.equal(filterUploads(vs, '', null, 'all').length, 4)
  assert.deepEqual(uploadProducts(vs), [{ id: 'P1', name: 'Azarine', n: 1 }, { id: 'P2', name: 'Wardah', n: 2 }])
})

test('pickProducts: every typed word, name-start first, then most videos; capped', () => {
  const ps = [
    { id: 'a', name: 'Wardah UV Shield Sunscreen', n: 2 },
    { id: 'b', name: 'Emina Sun Battle', n: 9 },
    { id: 'c', name: 'Azarine Sunscreen Gel', n: 5 },
    { id: 'd', name: 'Sunscreen Hydrasoothe', n: 1 },
  ]
  assert.deepEqual(pickProducts(ps, '').rows.map((p) => p.id), ['b', 'c', 'a', 'd'])
  assert.deepEqual(pickProducts(ps, 'sunscreen').rows.map((p) => p.id), ['d', 'c', 'a'])
  assert.deepEqual(pickProducts(ps, 'SHIELD wardah').rows.map((p) => p.id), ['a'])
  assert.deepEqual(pickProducts(ps, 'xyz').rows, [])
  const many = Array.from({ length: 120 }, (_, i) => ({ id: `p${i}`, name: `Serum ${i}`, n: 1 }))
  const r = pickProducts(many, 'serum')
  assert.equal(r.rows.length, 50)
  assert.equal(r.more, 70)
  assert.equal(pickProducts(ps, '').more, 0)
})
