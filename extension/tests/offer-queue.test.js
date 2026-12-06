const { test } = require('node:test')
const assert = require('node:assert/strict')
const { offerFromTexts } = require('../research/parse.js')
const { enqueue } = require('../research/rows.js')

test('offerFromTexts reads commission only when price x percent confirms it', () => {
  const o = offerFromTexts(['Komisi', 'Rp279.199', '17%', 'Rp47.464', 'Terjual 2RB+'])
  assert.deepEqual(o, { item_id: null, creators: null, commission: 47464, commission_pct: 17, seller: null, no_offer: false })
})
test('offerFromTexts gives up when the percentage is not unique', () => {
  assert.equal(offerFromTexts(['Rp279.199', '17%', '10%', 'Rp47.464']), null)
})
test('offerFromTexts gives up without a percentage or a confirming price', () => {
  assert.equal(offerFromTexts(['Rp279.199', 'Rp47.464']), null)
  assert.equal(offerFromTexts(['17%', 'Rp47.464']), null)
  assert.equal(offerFromTexts(['17%', 'Rp279.199', 'Rp12.000']), null)
})
test('offerFromTexts gives up when two amounts fit', () => {
  assert.equal(offerFromTexts(['10%', 'Rp100.000', 'Rp10.000', 'Rp50.000', 'Rp5.000']), null)
})
test('offerFromTexts ignores text that only contains a number', () => {
  assert.equal(offerFromTexts(['Komisi 17%', 'Rp279.199', 'hingga Rp47.464']), null)
  assert.equal(offerFromTexts(null), null)
})
test('enqueue keeps order, skips duplicates, the open page and bad ids', () => {
  const r = enqueue(['1'], ['2', '1', 3, '3', 'x', '', null, '9'], '9')
  assert.deepEqual(r, { queue: ['1', '2', '3'], added: ['2', '3'] })
})
test('enqueue does not mutate input and survives junk', () => {
  const q = ['1']
  enqueue(q, ['2'], null)
  assert.deepEqual(q, ['1'])
  assert.deepEqual(enqueue(undefined, undefined, null), { queue: [], added: [] })
})
