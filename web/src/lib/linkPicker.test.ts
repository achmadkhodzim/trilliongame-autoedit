import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProductLink } from './api.ts'
import { groupBySeller, isOfficial, matchLinks, pageOf, pickedFirst, sellerKey, suggested, suggestedPicks } from './linkPicker.ts'

let n = 0
function link(over: Partial<ProductLink> = {}): ProductLink {
  n += 1
  return { id: `L${n}`, product_id: 'P1', platform: 'shopee', url: `https://s.shopee.co.id/${n}`, seller: null, item_id: null, shop_id: null, active: true, created: 1, posts: 0, ...over }
}
const sold = (id: string, sold_month: number) => link({ id, stats: { sold_month } as ProductLink['stats'] })
const ids = (ls: ProductLink[]) => ls.map((l) => l.id)

test('suggested takes the limit in sold/month order', () => {
  const ls = [sold('a', 10), sold('b', 50), sold('c', 30), sold('d', 0), sold('e', 40)]
  assert.deepEqual(ids(suggested(ls, 'shopee', 3)), ['b', 'e', 'c'])
})

test('suggested falls back to 3 with no limit', () => {
  const ls = [sold('a', 10), sold('b', 50), sold('c', 30), sold('d', 0), sold('e', 40)]
  assert.equal(suggested(ls, 'shopee', null).length, 3)
})

test('suggested skips inactive and other-platform links', () => {
  const ls = [link({ id: 'a' }), link({ id: 'b', active: false }), link({ id: 'c', platform: 'tiktok' })]
  assert.deepEqual(ids(suggested(ls, 'shopee', 5)), ['a'])
})

test('suggested is empty with no links', () => {
  assert.deepEqual(suggested([], 'shopee', 3), [])
})

test('suggested on TikTok uses fewest videos', () => {
  const ls = [link({ id: 'a', platform: 'tiktok', posts: 4 }), link({ id: 'b', platform: 'tiktok', posts: 0 }), link({ id: 'c', platform: 'tiktok', posts: 2 })]
  assert.deepEqual(ids(suggested(ls, 'tiktok', 3)), ['b', 'c', 'a'])
})

test('isOfficial', () => {
  assert.equal(isOfficial('HEURA Official Store'), true)
  assert.equal(isOfficial('heura official'), true)
  assert.equal(isOfficial('Toko Heura'), false)
  assert.equal(isOfficial(null), false)
})

test('sellerKey', () => {
  assert.equal(sellerKey({ platform: 'shopee', shop_id: '77', seller: null }), 'shopee:77')
  assert.equal(sellerKey({ platform: 'shopee', shop_id: null, seller: ' Toko A ' }), 'shopee:name:toko a')
  assert.equal(sellerKey({ platform: 'shopee', shop_id: null, seller: null }), 'shopee:none')
})

test('matchLinks by title, seller and item id', () => {
  const a = link({ id: 'a', item_title: 'HEURA Blushed Lychee' })
  const b = link({ id: 'b', seller: 'HEURA Official' })
  const c = link({ id: 'c', item_id: '2299' })
  const all = [a, b, c]
  assert.deepEqual(ids(matchLinks(all, 'lychee', [])), ['a'])
  assert.deepEqual(ids(matchLinks(all, ' Official ', [])), ['b'])
  assert.deepEqual(ids(matchLinks(all, '2299', [])), ['c'])
  assert.deepEqual(ids(matchLinks(all, '', [])), ['a', 'b', 'c'])
})

test('matchLinks chips combine', () => {
  const a = link({ id: 'a', seller: 'X Official', posts: 0 })
  const b = link({ id: 'b', seller: 'X Official', posts: 2 })
  const c = link({ id: 'c', seller: 'Toko', posts: 0 })
  assert.deepEqual(ids(matchLinks([a, b, c], '', ['official', 'never'])), ['a'])
  const mk = (id: string, commission_pct?: number) => link({ id, stats: commission_pct === undefined ? null : ({ commission_pct } as ProductLink['stats']) })
  const cs = [mk('p', 10), mk('q', 9.5), mk('r', 17), mk('s')]
  assert.deepEqual(ids(matchLinks(cs, '', ['commission10'])), ['p', 'r'])
})

test('suggested follows the chosen sort', () => {
  const ls = [
    link({ id: 'a', stats: { sold_month: 90, commission: 1000 } as ProductLink['stats'] }),
    link({ id: 'b', stats: { sold_month: 10, commission: 9000 } as ProductLink['stats'] }),
    link({ id: 'c', stats: { sold_month: 50, commission: 5000 } as ProductLink['stats'] }),
  ]
  assert.deepEqual(ids(suggested(ls, 'shopee', 2, 'commission')), ['b', 'c'])
  assert.deepEqual(ids(suggested(ls, 'shopee', 2)), ['a', 'c'])
})

test('pageOf shows the first n and counts the rest', () => {
  const r = pageOf(['a', 'b', 'c', 'd', 'e'], 3)
  assert.deepEqual(r.rows, ['a', 'b', 'c'])
  assert.equal(r.left, 2)
  assert.equal(pageOf(['a'], 3).left, 0)
})

test('groupBySeller keeps first-seen order', () => {
  const g = groupBySeller([link({ id: 'a', shop_id: '1', seller: 'One' }), link({ id: 'b', shop_id: '2' }), link({ id: 'c', shop_id: '1' })])
  assert.equal(g.length, 2)
  assert.equal(g[0].links.length, 2)
  assert.equal(g[0].seller, 'One')
  assert.equal(g[1].seller, '')
})

test('pickedFirst keeps picked links outside the suggestions', () => {
  const [A, B, C] = [link({ id: 'A' }), link({ id: 'B' }), link({ id: 'C' })]
  assert.deepEqual(ids(pickedFirst([A, B], ['C', 'A'], [A, B, C])), ['A', 'B', 'C'])
})

test('suggestedPicks puts suggestions first, keeps others, and caps at the limit', () => {
  const own = new Set(['a', 'b', 'c', 'd'])
  assert.deepEqual(suggestedPicks(['d', 'x'], ['a', 'b'], own, 5), ['a', 'b', 'x'])
  assert.deepEqual(suggestedPicks(['x'], ['a', 'b', 'c'], own, 3), ['a', 'b', 'x'])
  assert.deepEqual(suggestedPicks(['d'], ['a', 'b', 'c'], own, 3), ['a', 'b', 'c'])
  assert.deepEqual(suggestedPicks(['x'], ['a', 'b'], own, null), ['a', 'b', 'x'])
})
