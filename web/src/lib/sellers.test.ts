import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Product, ProductLink } from './api.ts'
import { filterSellers, opportunities, sellerRows, sellerTiles, sortSellers, type SellerCounts } from './sellers.ts'

let n = 0
function link(product_id: string, over: Partial<ProductLink> = {}): ProductLink {
  n += 1
  return { id: `L${n}`, product_id, platform: 'shopee', url: `https://s.shopee.co.id/${n}`, seller: null, item_id: null, shop_id: null, active: true, created: 1, posts: 0, ...over }
}
const product = (id: string, links: ProductLink[]): Product => ({ id, name: id, has_photo: false, links })
const s1 = (pid: string, over: Partial<ProductLink> = {}) => link(pid, { shop_id: 'S1', seller: 'Acme Official', ...over })

const counts: SellerCounts = {
  'shopee:S1': { videos: 3, last_post: 50, products: { P1: { videos: 2, last_post: 50 }, P2: { videos: 1, last_post: 10 } } },
}

test('sellerRows groups one shop across products', () => {
  const products = [
    product('P1', [s1('P1'), s1('P1')]),
    product('P2', [s1('P2'), link('P2', { shop_id: 'S2', seller: 'Other', stats: { location: 'Jakarta' } })]),
  ]
  const rows = sellerRows(products, counts)
  const a = rows.find((r) => r.key === 'shopee:S1')!
  const b = rows.find((r) => r.key === 'shopee:S2')!
  assert.equal(a.products.length, 2)
  assert.equal(a.links, 3)
  assert.equal(a.videos, 3)
  assert.equal(a.lastPost, 50)
  assert.equal(a.name, 'Acme Official')
  assert.equal(a.products.find((p) => p.product.id === 'P1')!.videos, 2)
  assert.equal(b.videos, 0)
  assert.equal(b.lastPost, null)
  assert.equal(b.location, 'Jakarta')
})

test('inactive links count for videos but not links', () => {
  const products = [product('P1', [s1('P1'), s1('P1', { active: false })]), product('P3', [s1('P3', { active: false })])]
  const a = sellerRows(products, counts)[0]
  assert.equal(a.links, 1)
  assert.equal(a.videos, 3)
  assert.equal(a.products.length, 2)
  assert.equal(a.products.find((p) => p.product.id === 'P3')!.activeLinks, 0)
  const only = sellerRows([product('P3', [s1('P3', { active: false })])], counts)[0]
  assert.equal(only.hasUnused, false)
  assert.equal(only.links, 0)
})

test('filterSellers official and unused', () => {
  const rows = sellerRows([product('P1', [s1('P1', { posts: 0 }), link('P1', { shop_id: 'S9', seller: 'Plain' })])], counts)
  assert.deepEqual(filterSellers(rows, '', ['official']).map((r) => r.key), ['shopee:S1'])
  assert.equal(rows.every((r) => r.hasUnused), true)
  assert.equal(filterSellers(rows, '', ['official', 'unused']).length, 1)
})

test('filterSellers query matches the name case-insensitively', () => {
  const rows = sellerRows([product('P1', [s1('P1'), link('P1', { shop_id: 'S9', seller: 'Plain' })])], counts)
  assert.deepEqual(filterSellers(rows, ' acme ', []).map((r) => r.key), ['shopee:S1'])
})

test('sortSellers by videos then name', () => {
  const rows = sellerRows([product('P1', [link('P1', { shop_id: 'B', seller: 'bravo' }), link('P1', { shop_id: 'A', seller: 'alpha' }), s1('P1')])], counts)
  assert.deepEqual(sortSellers(rows, 'videos').map((r) => r.name), ['Acme Official', 'alpha', 'bravo'])
})

test('sortSellers by name ascending', () => {
  const rows = sellerRows([product('P1', [link('P1', { shop_id: 'B', seller: 'bravo' }), s1('P1'), link('P1', { shop_id: 'A', seller: 'alpha' })])], counts)
  assert.deepEqual(sortSellers(rows, 'name').map((r) => r.name), ['Acme Official', 'alpha', 'bravo'])
})

// ---- money numbers, tiles, Peluang, new sorts ----
const st = (pid: string, stats: ProductLink['stats'], over: Partial<ProductLink> = {}) => s1(pid, { stats, ...over })

test('commission is the max; no_offer links give none; pct is min-max', () => {
  const [a] = sellerRows([product('P1', [st('P1', { commission: 1000, commission_pct: 5 }), st('P1', { commission: 3000, commission_pct: 9.5 }), st('P1', { commission: 99999, commission_pct: 50, no_offer: true })])], counts)
  assert.equal(a.money.commission, 3000)
  assert.deepEqual(a.money.commissionPct, { min: 5, max: 9.5 })
})

test('creators is a max, sold per month is a sum, price is a range', () => {
  const [a] = sellerRows([product('P1', [st('P1', { creators: 100, sold_month: 10, price: 50000 }), st('P1', { creators: 300, sold_month: 5, price: 20000 })])], counts)
  assert.equal(a.money.creators, 300)
  assert.equal(a.money.sold, 15)
  assert.deepEqual(a.money.price, { min: 20000, max: 50000 })
})

test('an inactive link is out of the money numbers but its videos still count', () => {
  const [a] = sellerRows([product('P1', [st('P1', { commission: 1000, sold_month: 5 }), st('P1', { commission: 9000, sold_month: 100, creators: 900 }, { active: false })])], counts)
  assert.equal(a.money.commission, 1000)
  assert.equal(a.money.sold, 5)
  assert.equal(a.money.creators, null)
  assert.equal(a.videos, 3)
})

test('a missing value is null, never 0', () => {
  const [a] = sellerRows([product('P1', [s1('P1'), st('P1', { commission: 5, no_offer: true })])], counts)
  assert.deepEqual(a.money, { commission: null, commissionPct: null, sold: null, creators: null, price: null, rating: null })
  const [b] = sellerRows([product('P1', [s1('P1', { active: false })])], counts)
  assert.equal(b.money.sold, null)
  assert.equal(b.products[0].best, null)
})

test('rating is weighted by sold per month, weight 1 when missing', () => {
  const [a] = sellerRows([product('P1', [st('P1', { rating: 5, sold_month: 30 }), st('P1', { rating: 4, sold_month: 10 })])], counts)
  assert.equal(a.money.rating, 4.75)
  const [b] = sellerRows([product('P1', [st('P1', { rating: 5 }), st('P1', { rating: 4 })])], counts)
  assert.equal(b.money.rating, 4.5)
  const [c] = sellerRows([product('P1', [st('P1', { rating: 5, sold_month: 0 }), st('P1', { rating: 4, sold_month: 0 })])], counts)
  assert.equal(c.money.rating, 4.5)
})

test('best link: highest commission, tie goes to higher sold per month; no_offer loses', () => {
  const lo = st('P1', { commission: 1000, sold_month: 99 })
  const a = st('P1', { commission: 2000, sold_month: 1 })
  const b = st('P1', { commission: 2000, sold_month: 7 })
  const no = st('P1', { commission: 5000, no_offer: true })
  const [r] = sellerRows([product('P1', [lo, a, b, no, st('P1', { commission: 9000 }, { active: false })])], counts)
  assert.equal(r.products[0].best?.id, b.id)
  assert.equal(r.products[0].money.sold, 107) // 99 + 1 + 7; the no_offer link has no sold
})

test('products inside a shop sort by best commission, unknown last', () => {
  const [r] = sellerRows([product('P1', [st('P1', { commission: 100 })]), product('P2', [st('P2', { commission: 900 })]), product('P3', [s1('P3')])], counts)
  assert.deepEqual(r.products.map((p) => p.product.id), ['P2', 'P1', 'P3'])
})

test('unused counts are active links with 0 posts', () => {
  const [r] = sellerRows([product('P1', [s1('P1', { posts: 0 }), s1('P1', { posts: 2 }), s1('P1', { posts: 0, active: false })])], counts)
  assert.equal(r.unusedLinks, 1)
  assert.equal(r.links, 2)
  assert.equal(r.products[0].unused, 1)
})

test('filterSellers also matches product names; never chip means 0 videos', () => {
  const products = [{ ...product('P1', [s1('P1')]), name: 'Serum Glow' }, product('P2', [link('P2', { shop_id: 'S9', seller: 'Plain' })])]
  const rows = sellerRows(products, counts)
  assert.deepEqual(filterSellers(rows, 'glow', []).map((r) => r.key), ['shopee:S1'])
  assert.deepEqual(filterSellers(rows, '', ['never']).map((r) => r.key), ['shopee:S9'])
})

const shop = (id: string, over: Partial<ProductLink> = {}) => link('P1', { shop_id: id, seller: id, ...over })
const mk = () => sellerRows([product('P1', [
  shop('A', { stats: { commission: 500, sold_month: 10 }, posts: 1 }),
  shop('B', { stats: { commission: 900, sold_month: 5 } }),
  shop('C', { stats: { commission: 700, sold_month: 99 } }),
  shop('D'),
  shop('E', { stats: { commission: 9999 }, active: false }),
])], { 'shopee:A': { videos: 2, last_post: 5, products: {} } })

test('sellerTiles', () => {
  const t = sellerTiles(mk(), true)
  assert.equal(t.shops, 5)
  assert.equal(t.used, 1)
  assert.equal(t.never, 4)
  assert.equal(t.unusedLinks, 3) // B, C, D active unused
  assert.equal(t.unusedShops, 3)
  assert.deepEqual([t.topCommission?.value, t.topCommission?.name], [900, 'B'])
  assert.deepEqual([t.bestSeller?.value, t.bestSeller?.name], [99, 'C'])
  const w = sellerTiles(mk(), false)
  assert.equal(w.used, null)
  assert.equal(w.never, null)
  assert.equal(w.shops, 5)
})

test('opportunities: never-posted shops with an active link, best commission first, only when ready', () => {
  assert.deepEqual(opportunities(mk(), true).map((r) => r.name), ['B', 'C', 'D'])
  assert.deepEqual(opportunities(mk(), true, 2).map((r) => r.name), ['B', 'C'])
  assert.deepEqual(opportunities(mk(), false), [])
})

test('new sorts: commission, sold, unused, last_used', () => {
  const rows = mk()
  assert.deepEqual(sortSellers(rows, 'commission').map((r) => r.name), ['B', 'C', 'A', 'D', 'E'])
  assert.deepEqual(sortSellers(rows, 'sold').map((r) => r.name).slice(0, 3), ['C', 'A', 'B'])
  assert.deepEqual(sortSellers(rows, 'unused').map((r) => r.name).slice(0, 2), ['B', 'C'])
  assert.equal(sortSellers(rows, 'last_used')[0].name, 'A')
})
