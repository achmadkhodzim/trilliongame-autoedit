import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Product, ProductLink } from './api.ts'
import { filterSellers, sellerRows, sortSellers, type SellerCounts } from './sellers.ts'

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
