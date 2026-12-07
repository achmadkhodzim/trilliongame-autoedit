import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Product, ProductLink } from './api.ts'
import { matchProduct, nextSort, parseSort, rp, shortUrl, sortProducts, summarize, DEFAULT_SORT } from './productTable.ts'

const link = (o: Partial<ProductLink>): ProductLink =>
  ({ id: 'L1', product_id: 'P1', platform: 'shopee', url: 'https://s.shopee.co.id/a', seller: null, item_id: '1', shop_id: '1', active: true, created: 0, ...o }) as ProductLink
const prod = (o: Partial<Product>): Product => ({ id: 'P1', name: 'X', has_photo: true, links: [], ...o }) as Product

test('summarize takes the best numbers over active Shopee links', () => {
  const s = summarize(prod({
    links: [
      link({ seller: 'Toko A', stats: { price: 120000, commission: 9000, commission_pct: 9, sold_month: 50, creators: 400 }, posts: 2 }),
      link({ seller: 'Toko B', stats: { price: 99000, commission: 15000, commission_pct: 17, sold_month: 900, creators: 30 }, posts: 1 }),
      link({ seller: 'Toko A', stats: { no_offer: true, commission: 99999, price: 50000 } }), // no offer: its commission does not count
      link({ seller: 'Gone', active: false, stats: { price: 1 } }),
      link({ platform: 'tiktok', seller: 'TT', url: 'https://vt.tiktok.com/x' }),
    ],
  }))
  assert.equal(s.price, 50000)
  assert.equal(s.commission, 15000)
  assert.equal(s.commissionPct, 17)
  assert.equal(s.soldMonth, 900)
  assert.equal(s.creators, 30)
  assert.equal(s.noOffer, false)
  assert.equal(s.shopee, 3)
  assert.equal(s.tiktok, 1)
  assert.equal(s.posts, 3)
  assert.deepEqual(s.shops, ['Toko A', 'Toko B'])
})

test('summarize: no numbers gives nulls; every read link without an offer is noOffer', () => {
  const empty = summarize(prod({ links: [link({})] }))
  assert.equal(empty.price, null)
  assert.equal(empty.commission, null)
  assert.equal(empty.noOffer, false)
  assert.equal(summarize(prod({ links: [link({ stats: { no_offer: true } }), link({})] })).noOffer, true)
})

test('sortProducts puts missing numbers last in both directions, ties newest first', () => {
  const rows = [
    prod({ id: 'a', name: 'beta', created: 1, links: [link({ stats: { price: 300 } })] }),
    prod({ id: 'b', name: 'Alpha', created: 2, links: [] }),
    prod({ id: 'c', name: 'gamma', created: 3, links: [link({ stats: { price: 100 } })] }),
    prod({ id: 'd', name: '', created: 4, links: [link({ stats: { price: 300 } })] }),
  ].map((p) => ({ p, s: summarize(p) }))
  const ids = (k: Parameters<typeof sortProducts>[1]) => sortProducts(rows, k).map((r) => r.p.id).join('')
  assert.equal(ids({ key: 'price', dir: 'asc' }), 'cdab')
  assert.equal(ids({ key: 'price', dir: 'desc' }), 'dacb')
  assert.equal(ids({ key: 'name', dir: 'asc' }), 'bacd')
  assert.equal(ids({ key: 'added', dir: 'desc' }), 'dcba')
})

test('nextSort flips the same column and starts others in their own direction', () => {
  assert.deepEqual(nextSort({ key: 'price', dir: 'asc' }, 'price'), { key: 'price', dir: 'desc' })
  assert.deepEqual(nextSort({ key: 'price', dir: 'asc' }, 'commission'), { key: 'commission', dir: 'desc' })
  assert.deepEqual(nextSort(DEFAULT_SORT, 'name'), { key: 'name', dir: 'asc' })
})

test('parseSort falls back to the default', () => {
  assert.deepEqual(parseSort('sold_month:asc'), { key: 'sold_month', dir: 'asc' })
  assert.deepEqual(parseSort('bogus:asc'), DEFAULT_SORT)
  assert.deepEqual(parseSort(null), DEFAULT_SORT)
})

test('matchProduct needs every word, accents and case ignored, shops included', () => {
  const p = prod({ id: 'P0007', name: 'Serum Vitamin C', links: [link({ seller: 'Toko Cantik' })] })
  assert.ok(matchProduct(p, 'serum c'))
  assert.ok(matchProduct(p, 'cántik'))
  assert.ok(matchProduct(p, 'p0007'))
  assert.ok(!matchProduct(p, 'serum toner'))
  assert.ok(matchProduct(p, '  '))
})

test('rp and shortUrl', () => {
  assert.equal(rp(47464), 'Rp47.464')
  assert.equal(shortUrl('https://www.shopee.co.id/item/1/'), 'shopee.co.id/item/1')
})
