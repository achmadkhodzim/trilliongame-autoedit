import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Product, ProductLink } from './api.ts'
import { msgs } from './i18n.ts'
import { dataFrom, extraLine, needsOffer, needsSales, offerCount, statLine } from './linkStats.ts'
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

const link = (item_id: string | null, stats: ProductLink['stats'] = null, more: Partial<ProductLink> = {}): ProductLink => ({
  id: 'L' + item_id, product_id: 'P', platform: 'shopee', url: 'u', seller: null, item_id, shop_id: '9', active: true,
  created: 0, stats, ...more,
})
test('needsOffer: a Shopee link never read; known commission or no offer is read', () => {
  assert.equal(needsOffer(link('1')), true)
  assert.equal(needsOffer(link('1', { sold_month: 5 })), true)
  assert.equal(needsOffer(link('1', { commission_pct: 0 })), false)
  assert.equal(needsOffer(link('1', { no_offer: true })), false)
  assert.equal(needsOffer(link(null)), false)
  assert.equal(needsOffer(link('1', null, { active: false })), false)
  assert.equal(needsOffer(link('1', null, { platform: 'tiktok' })), false)
})
test('offerCount: links missing sales or commission, or every readable link of the picked products', () => {
  const products = [
    { id: 'A', links: [link('1'), link('2', { commission: 900, sold_month: 5 }), link('4', { commission: 900 })] },
    { id: 'B', links: [link('3', { no_offer: true, sold_total: 40 })] },
    { id: 'C' },
  ] as unknown as Product[]
  assert.equal(offerCount(products, new Set()), 2) // 1: nothing read; 4: no sales numbers yet
  assert.equal(offerCount(products, new Set(['A', 'B'])), 4)
  assert.equal(offerCount(products, new Set(['C'])), 0)
})

test('needsSales: an active Shopee link without sold numbers', () => {
  assert.equal(needsSales(link('1')), true)
  assert.equal(needsSales(link('1', { sold_total: 3 })), false)
  assert.equal(needsSales(link('1', null, { active: false })), false)
  assert.equal(needsSales(link('1', null, { platform: 'tiktok' })), false)
})

test('statLine can leave the commission % out (the caller shows it as a coloured badge)', () => {
  const line = statLine({ commission_pct: 17, commission: 5185, sold_month: 3497 }, undefined, { pct: false })
  assert.ok(!line.includes('%'), line)
  assert.ok(line.includes('5.185') || line.includes('5,185'), line)
})
