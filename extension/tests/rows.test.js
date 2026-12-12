const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mergeRows, applyOffer, expire, getAllTargets, toSaveItem, leadFirst, TTL_MS, RECENT_MS } = require('../research/rows.js')

test('mergeRows keeps ticks and offer data', () => {
  let s = mergeRows({}, [{ item_id: '1', sold_month: 5 }], 1000)
  s = applyOffer({ ...s, 1: { ...s['1'], ticked: true } }, { item_id: '1', commission: 10, no_offer: false }, 2000)
  s = mergeRows(s, [{ item_id: '1', sold_month: 7 }], 3000)
  assert.deepEqual([s['1'].sold_month, s['1'].ticked, s['1'].commission, s['1'].offer_at, s['1'].seen_at], [7, true, 10, 2000, 3000])
})
test('mergeRows does not mutate input', () => {
  const a = {}
  mergeRows(a, [{ item_id: '1' }], 1)
  assert.deepEqual(a, {})
})
test('applyOffer creates row and fills seller only when missing', () => {
  let s = applyOffer({}, { item_id: '2', seller: 'X', commission: 1, no_offer: false }, 5)
  assert.equal(s['2'].seller, 'X')
  s = applyOffer({ 3: { item_id: '3', seller: 'Own' } }, { item_id: '3', seller: 'X', no_offer: false }, 5)
  assert.equal(s['3'].seller, 'Own')
})
test('expire drops only items past 3 days since last collected', () => {
  const s = { a: { seen_at: 0 }, b: { seen_at: 0, offer_at: TTL_MS - 1 } }
  assert.deepEqual(Object.keys(expire(s, TTL_MS)), ['b'])
})
test('getAllTargets keeps page order and skips offers read in the last 24 h', () => {
  const s = { a: { offer_at: 0 }, b: { offer_at: RECENT_MS * 2 - 5 }, c: {} }
  assert.deepEqual(getAllTargets(['c', 'b', 'a'], s, RECENT_MS * 2), ['c', 'a'])
})
test('toSaveItem shapes the save payload', () => {
  const row = { item_id: '1', shop_id: '2', name: 'n', image: 'i', seller: 's', price: 100, sold_total: 9, sold_month: 3,
    revenue_month: 300, likes: 4, location: 'L', listed_at: 7, rating: 4.5, is_ad: false, creators: 8, commission: 10, commission_pct: 5, ticked: true }
  const n = toSaveItem(row, { target: 'new' })
  assert.deepEqual([n.item_id, n.shop_id, n.name, n.image, n.seller, n.target, n.product_id], ['1', '2', 'n', 'i', 's', 'new', undefined])
  assert.equal(n.stats.price, 100)
  assert.equal(n.stats.commission, 10)
  assert.equal('ticked' in n.stats, false)
  assert.equal('name' in n.stats, false)
  const e = toSaveItem(row, { target: 'existing', product_id: 42 })
  assert.deepEqual([e.target, e.product_id], ['existing', 42])
})

const { parseOffer } = require('../research/parse.js')
test('applyOffer no-offer flow uses the given item id', () => {
  const s = applyOffer({}, parseOffer({ code: 1, data: null }), 99, '43874202159')
  assert.deepEqual([s['43874202159'].no_offer, s['43874202159'].offer_at], [true, 99])
})
test('applyOffer without any id returns the store unchanged', () => {
  const s = { a: {} }
  assert.equal(applyOffer(s, parseOffer({ code: 1, data: null }), 99), s)
  assert.equal('null' in applyOffer(s, { item_id: null }, 1), false)
})
test('mergeRows null does not overwrite existing value', () => {
  let s = applyOffer({}, { item_id: '1', seller: 'S', no_offer: false }, 1)
  s = mergeRows(s, [{ item_id: '1', seller: null, sold_month: 3 }], 2)
  assert.deepEqual([s['1'].seller, s['1'].sold_month], ['S', 3])
})
test('getAllTargets de-duplicates', () => {
  assert.deepEqual(getAllTargets(['a', 'b', 'a'], {}, 1), ['a', 'b'])
})
test('toSaveItem returns null without a shop id', () => {
  assert.equal(toSaveItem({ item_id: '1' }, { target: 'new' }), null)
  assert.equal(toSaveItem({ item_id: '1', shop_id: '' }, { target: 'new' }), null)
})

const { isSaved, offerPending, capturedAt } = require('../research/rows.js')
test('isSaved only while nothing newer was read since the save', () => {
  assert.equal(isSaved({ seen_at: 100 }), false)
  assert.equal(isSaved({ seen_at: 100, offer_at: 200, saved_at: 200 }), true)
  assert.equal(isSaved({ seen_at: 300, offer_at: 200, saved_at: 250 }), false) // seen again later
  assert.equal(isSaved({ seen_at: 100, offer_at: 300, saved_at: 250 }), false) // offer read later
  assert.equal(isSaved({ saved_at: 5 }), true)
})
test('offerPending: queued or being read now', () => {
  assert.equal(offerPending('7', ['5', '7'], null), true)
  assert.equal(offerPending(7, [], '7'), true)
  assert.equal(offerPending('7', ['5'], '6'), false)
  assert.equal(offerPending('7', undefined, null), false)
})
test('toSaveItem carries the capture time in unix seconds', () => {
  assert.equal(capturedAt({ seen_at: 1000, offer_at: 3000 }), 3000)
  assert.equal(toSaveItem({ item_id: '1', shop_id: '2', seen_at: 5000, offer_at: 2000 }, { target: 'new' }).captured_at, 5)
  assert.equal('captured_at' in toSaveItem({ item_id: '1', shop_id: '2' }, { target: 'new' }), false)
})

test('toSaveItem: a group choice carries its key, no product id', () => {
  const R = require('../research/rows.js')
  const it = R.toSaveItem({ item_id: '701', shop_id: '9', name: 'A' }, { target: 'group', group: 'g1' })
  assert.equal(it.target, 'group')
  assert.equal(it.group, 'g1')
  assert.equal(it.product_id, undefined)
  assert.equal(R.toSaveItem({ item_id: '701', shop_id: '9' }, { target: 'new' }).group, undefined)
})

test('leadFirst sends the chosen item first, so the group takes its title as the product name', () => {
  const items = [{ item_id: '1' }, { item_id: '2' }, { item_id: '3' }]
  assert.deepEqual(leadFirst(items, '3').map((x) => x.item_id), ['3', '1', '2'])
  assert.deepEqual(leadFirst(items, '9').map((x) => x.item_id), ['1', '2', '3'])
  assert.deepEqual(items.map((x) => x.item_id), ['1', '2', '3'])
})
