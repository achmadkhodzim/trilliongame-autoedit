import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deltaPct, PCT_PRESETS, pctText, rpShort, storeProducts, summaryUrl, targetValue, type ProductRow } from './commission.ts'

test('rpShort: Indonesian and English short rupiah', () => {
  assert.equal(rpShort(30538180, 'id'), 'Rp30,5 jt')
  assert.equal(rpShort(10000, 'id'), 'Rp10 rb')
  assert.equal(rpShort(161800, 'id'), 'Rp161,8 rb')
  assert.equal(rpShort(1200000000, 'id'), 'Rp1,2 M')
  assert.equal(rpShort(950, 'id'), 'Rp950')
  assert.equal(rpShort(0, 'id'), 'Rp0')
  assert.equal(rpShort(30538180, 'en'), 'Rp30.5M')
  assert.equal(rpShort(161800, 'en'), 'Rp161.8k')
  assert.equal(rpShort(1200000000, 'en'), 'Rp1.2B')
})

test('pctText: one decimal, comma in Indonesian, no trailing zero', () => {
  assert.equal(pctText(13.5, 'id'), '13,5%')
  assert.equal(pctText(18, 'id'), '18%')
  assert.equal(pctText(13.5, 'en'), '13.5%')
  assert.equal(pctText(18, 'en'), '18%')
})

test('deltaPct: change against the previous period', () => {
  assert.equal(deltaPct(120, 100), 20)
  assert.equal(deltaPct(1, 0), null)
  assert.equal(deltaPct(1, null), null)
  assert.equal(deltaPct(1, undefined), null)
})

test('summaryUrl: omits empty values, mine only when matched', () => {
  assert.equal(summaryUrl({ source: 'A', range: null, mine: true }, false), '/api/commission/summary?source=A')
  assert.match(summaryUrl({ source: 'A', range: null, mine: true }, true), /mine=1/)
  assert.match(summaryUrl({ source: 'A', range: null, pct: [15, 100] }, true), /pct_min=15&pct_max=100/)
  assert.match(summaryUrl({ source: 'A', range: { from: 1, to: 2 } }, true), /since=1&until=2/)
  const u = summaryUrl({ source: 'A', range: null, shop_id: '', l1: 'Beauty', channel: 'live', buyer: 'new' }, true)
  assert.doesNotMatch(u, /shop_id/)
  assert.match(u, /l1=Beauty/)
  assert.match(u, /channel=live/)
  assert.match(u, /buyer=new/)
})

test('PCT_PRESETS: all plus four bands', () => {
  assert.deepEqual(PCT_PRESETS.map((p) => p.range), [null, [0, 0], [1, 9], [10, 14], [15, 100]])
})

const row = (item_id: string, shop_id: string, commission: number) =>
  ({ item_id, shop_id, commission }) as ProductRow

test('storeProducts: one store, commission high to low', () => {
  const rows = [row('a', 's1', 5), row('b', 's2', 99), row('c', 's1', 50)]
  assert.deepEqual(storeProducts(rows, 's1').map((r) => r.item_id), ['c', 'a'])
  assert.deepEqual(storeProducts(rows, 'nope'), [])
})

test('targetValue: the upload target field', () => {
  assert.equal(targetValue({ kind: 'new', name: 'Akun Live' }), 'new:Akun Live')
  assert.equal(targetValue({ kind: 'account', id: 'A1' }), 'account:A1')
  assert.equal(targetValue({ kind: 'source', id: 'CS1' }), 'source:CS1')
  assert.equal(targetValue({ kind: 'peek' }), 'peek')
})
