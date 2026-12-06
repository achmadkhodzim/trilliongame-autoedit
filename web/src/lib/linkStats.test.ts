import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProductLink } from './api.ts'
import { msgs } from './i18n.ts'
import { dataFrom, extraLine, statLine } from './linkStats.ts'
import { sortLinks } from './links.ts'

test('statLine shows commission, sales and creators in order', () => {
  assert.equal(statLine({ commission_pct: 17, commission: 47464, sold_month: 2000, creators: 409 }, msgs('en')),
    '17% · Rp47.464/sale · 2.000 sold/mo · 409 creators')
  assert.equal(statLine({ commission_pct: 9.5, sold_month: 2000 }, msgs('id')), '9,5% · 2.000 terjual/bln')
})
test('statLine says when there is no affiliate offer', () => {
  assert.equal(statLine({ no_offer: true, sold_month: 5 }, msgs('en')), 'No affiliate offer · 5 sold/mo')
  assert.equal(statLine({ no_offer: true, commission: 900, commission_pct: 9, sold_month: 5 }, msgs('en')),
    'No affiliate offer · 5 sold/mo')
})
test('statLine per sale in Indonesian', () => {
  assert.equal(statLine({ commission_pct: 17, commission: 47464 }, msgs('id')), '17% · Rp47.464/penjualan')
})
test('statLine leaves out missing parts', () => {
  assert.equal(statLine({}, msgs('en')), '')
  assert.equal(statLine({ creators: 1 }, msgs('en')), '1 creator')
})
test('extraLine shows total sold, revenue, likes and the listed date', () => {
  const s = { sold_total: 12000, revenue_month: 94928000, likes: 3500, listed_at: Date.UTC(2023, 0, 28, 12) / 1000 }
  assert.equal(extraLine(s, msgs('en')), '12.000 sold · Rp94.928.000/mo revenue · 3.500 likes · Listed 28 Jan 2023')
  assert.equal(extraLine(s, msgs('id')), '12.000 terjual · Omzet Rp94.928.000/bln · 3.500 suka · Tayang 28 Jan 2023')
})
test('dataFrom is day and short month in the language', () => {
  const at = Date.UTC(2026, 11, 12, 12) / 1000
  assert.equal(dataFrom(at, msgs('en')), 'data from 12 Dec')
  assert.equal(dataFrom(at, msgs('id')), 'data dari 12 Des')
})
test('sortLinks by commission and monthly sales puts links without stats last', () => {
  const l = (id: string, stats: object | null) => ({ id, created: 0, stats }) as ProductLink
  assert.deepEqual(sortLinks([l('a', null), l('b', { commission: 5 }), l('c', { commission: 9 })], 'commission').map((x) => x.id), ['c', 'b', 'a'])
  assert.deepEqual(sortLinks([l('a', { sold_month: 1 }), l('b', null), l('c', { sold_month: 3 })], 'sold_month').map((x) => x.id), ['c', 'a', 'b'])
})
test('sortLinks by commission puts no-offer links last, like no numbers', () => {
  const l = (id: string, stats: object | null, created = 0) => ({ id, created, stats }) as ProductLink
  const got = sortLinks([l('a', { no_offer: true, commission: 99 }, 2), l('b', { commission: 5 }), l('c', null, 1)], 'commission')
  assert.deepEqual(got.map((x) => x.id), ['b', 'a', 'c'])
})
