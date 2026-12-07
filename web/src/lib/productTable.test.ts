import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Product, ProductLink } from './api.ts'
import { matchProduct, nextSort, overall, parseSort, rangeText, rp, shortUrl, sortProducts, summarize, DEFAULT_SORT } from './productTable.ts'

const link = (o: Partial<ProductLink>): ProductLink =>
  ({ id: 'L1', product_id: 'P1', platform: 'shopee', url: 'https://s.shopee.co.id/a', seller: null, item_id: '1', shop_id: '1', active: true, created: 0, ...o }) as ProductLink
const prod = (o: Partial<Product>): Product => ({ id: 'P1', name: 'X', has_photo: true, links: [], ...o }) as Product

test('summarize gives the table the detail page numbers over active Shopee links', () => {
  const s = summarize(prod({
    links: [
      link({ seller: 'Toko A', stats: { price: 120000, commission: 9000, commission_pct: 9, sold_month: 50, creators: 400 }, posts: 2 }),
      link({ seller: 'Toko B', stats: { price: 99000, commission: 15000, commission_pct: 17, sold_month: 900, creators: 30 }, posts: 1 }),
      link({ seller: 'Toko A', stats: { no_offer: true, commission: 99999, price: 50000 } }), // no offer: its commission does not count
      link({ seller: 'Gone', active: false, stats: { price: 1 } }),
      link({ platform: 'tiktok', seller: 'TT', url: 'https://vt.tiktok.com/x' }),
    ],
  }))
  assert.deepEqual(s.price, { lo: 50000, hi: 120000 })
  assert.deepEqual(s.commission, { lo: 9000, hi: 15000 })
  assert.deepEqual(s.commissionPct, { lo: 9, hi: 17 })
  assert.equal(s.soldMonth, 950) // added up, as on the detail page
  assert.equal(s.creators, 430)
  assert.equal(s.creatorLinks, 2)
  assert.deepEqual(s, { ...overall(prod({ links: [] })), ...s }) // same shape as overall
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
    prod({ id: 'e', name: 'eps', created: 0, links: [link({ stats: { price: 900, commission: 50 } }), link({ stats: { price: 200, commission: 10 } })] }),
  ].map((p) => ({ p, s: summarize(p) }))
  const ids = (k: Parameters<typeof sortProducts>[1]) => sortProducts(rows, k).map((r) => r.p.id).join('')
  assert.equal(ids({ key: 'price', dir: 'asc' }), 'cedab') // by the cheapest shop
  assert.equal(ids({ key: 'price', dir: 'desc' }), 'daecb')
  assert.equal(ids({ key: 'commission', dir: 'desc' }), 'edcba') // by the best-paying shop
  assert.equal(ids({ key: 'name', dir: 'asc' }), 'baecd')
  assert.equal(ids({ key: 'added', dir: 'desc' }), 'dcbae')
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

test('overall: ranges for price and commission, sums for sales and creators, rating by sales', () => {
  const o = overall(prod({
    links: [
      link({ stats: { price: 120000, commission: 9000, commission_pct: 9, sold_month: 50, sold_total: 100, creators: 400, rating: 4.0 } }),
      link({ stats: { price: 99000, commission: 15000, commission_pct: 17, sold_month: 900, sold_total: 300, rating: 5.0 } }),
      link({ stats: { no_offer: true, commission: 99999, price: 50000 } }), // no offer: its commission does not count
      link({ active: false, stats: { price: 1, sold_month: 5000 } }),
      link({ platform: 'tiktok', url: 'https://vt.tiktok.com/x' }),
    ],
  }))
  assert.deepEqual(o.price, { lo: 50000, hi: 120000 })
  assert.deepEqual(o.commission, { lo: 9000, hi: 15000 })
  assert.deepEqual(o.commissionPct, { lo: 9, hi: 17 })
  assert.equal(o.soldMonth, 950)
  assert.equal(o.soldTotal, 400)
  assert.equal(o.creators, 400)
  assert.equal(o.creatorLinks, 1)
  assert.equal(o.rating, 4.75)
  assert.equal(o.shopee, 3)
  assert.equal(o.noOffer, false)
  const empty = overall(prod({ links: [link({})] }))
  assert.equal(empty.price, null)
  assert.equal(empty.soldMonth, null)
  assert.equal(empty.rating, null)
})

test('rangeText shows one number when both ends match', () => {
  assert.equal(rangeText({ lo: 35000, hi: 38950 }, rp), 'Rp35.000 – Rp38.950')
  assert.equal(rangeText({ lo: 5, hi: 5 }, String), '5')
})
