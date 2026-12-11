import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProductLink } from './api.ts'
import { DEFAULT_LINK_SORT, SLIM_COLS, canReadAgain, nextLinkSort, parseLinkSort, sortLinkRows, thumbUrl } from './linkTable.ts'

const L = (id: string, o: Partial<ProductLink>): ProductLink =>
  ({ id, product_id: 'P1', platform: 'shopee', url: 'u', seller: null, item_id: null, shop_id: null, active: true, created: 0, ...o }) as ProductLink

const rows = [
  L('a', { item_title: 'Beta', created: 1, posts: 3, stats: { commission: 5000, price: 90000 } }),
  L('b', { item_title: 'alpha', created: 2, posts: 0, stats: { commission: 9000 } }),
  L('c', { item_title: 'Gamma', created: 3, posts: 1, stats: { no_offer: true, commission: 99999, price: 50000 } }),
  L('d', { item_title: 'Delta', created: 4, active: false, stats: { commission: 20000 } }),
  L('e', { seller: null, created: 5, posts: 0 }),
]
const ids = (s: Parameters<typeof sortLinkRows>[1]) => sortLinkRows(rows, s).map((l) => l.id).join('')

test('sortLinkRows: active first, missing values last, no-offer has no commission', () => {
  assert.equal(ids({ key: 'commission', dir: 'desc' }), 'baecd')
  assert.equal(ids({ key: 'commission', dir: 'asc' }), 'abecd')
  assert.equal(ids({ key: 'price', dir: 'asc' }), 'caebd')
  assert.equal(ids({ key: 'shop', dir: 'asc' }), 'baced')
  assert.equal(ids({ key: 'videos', dir: 'asc' }), 'ebcad')
})

test('nextLinkSort and parseLinkSort', () => {
  assert.deepEqual(nextLinkSort(DEFAULT_LINK_SORT, 'commission'), { key: 'commission', dir: 'asc' })
  assert.deepEqual(nextLinkSort(DEFAULT_LINK_SORT, 'videos'), { key: 'videos', dir: 'asc' })
  assert.deepEqual(parseLinkSort('rating:desc'), { key: 'rating', dir: 'desc' })
  assert.deepEqual(parseLinkSort('nope:desc'), DEFAULT_LINK_SORT)
})

test('thumbUrl asks Shopee for the small version once', () => {
  const u = 'https://down-id.img.susercontent.com/file/id-11134207-abc'
  assert.equal(thumbUrl(u), `${u}_tn`)
  assert.equal(thumbUrl(`${u}_tn`), `${u}_tn`)
  assert.equal(thumbUrl('/api/products/P1/photo'), '/api/products/P1/photo')
})

test('a Shopee link can be read again with stored ids or a full product address', () => {
  assert.equal(canReadAgain(L('a', { item_id: '111', shop_id: '9' })), true)
  assert.equal(canReadAgain(L('a', { item_id: '28863593119', url: 'https://shopee.co.id/Parfum-i.676595853.28863593119?x=1' })), true)
  assert.equal(canReadAgain(L('a', { url: 'https://shopee.co.id/product/9/111' })), true)
  assert.equal(canReadAgain(L('a', { item_id: '5', url: 'https://shopee.co.id/x-i.9.111' })), false) // another item
  assert.equal(canReadAgain(L('a', { item_id: '111', url: 'https://s.shopee.co.id/abc' })), false)
  assert.equal(canReadAgain(L('a', { platform: 'tiktok', url: 'https://vt.tiktok.com/x/' })), false)
})

test('the name column sorts Shopee links by their listing title (not the shop), TikTok by seller', () => {
  const r = [
    L('x', { seller: 'Zeta', item_title: 'Apel Malang' }),
    L('y', { seller: 'Alpha', item_title: 'Mangga' }),
    L('z', { platform: 'tiktok', seller: 'Belimbing' }),
    L('w', { seller: 'Aaa' }), // title not read yet: last
  ]
  assert.equal(sortLinkRows(r, { key: 'shop', dir: 'asc' }).map((l) => l.id).join(''), 'xzyw')
})

test('the slim table has five sortable columns, and videos still sort by posts', () => {
  assert.deepEqual(SLIM_COLS, ['shop', 'commission', 'sold_month', 'videos', 'last_used'])
  assert.equal(sortLinkRows(rows, { key: 'videos', dir: 'desc' }).map((l) => l.id).join(''), 'acebd')
})
