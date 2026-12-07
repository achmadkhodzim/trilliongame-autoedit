const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const R = require('../research/parse.js')

const pdp = {
  error: null,
  data: {
    item: { item_id: 26342199389, shop_id: 59763733, title: 'WARDAH Serum Spray', image: 'id-abc', price: 12900000000,
      price_min: 12900000000, price_max: 49773000000, ctime: 1758849066, brand: 'WARDAH', shop_location: 'KOTA YOGYAKARTA',
      item_rating: { rating_star: 4.95 }, categories: [{ display_name: 'Perawatan & Kecantikan' }, { display_name: 'Serum' }] },
    product_review: { total_rating_count: 31256, cmt_count: 31256, liked_count: 37496, historical_sold: null, historical_sold_display: '10RB+' },
    shop_detailed: { name: 'Wardah Official Shop', follower_count: 7881534, item_count: 618, ctime: 1500000000, is_official_shop: true },
    account: { user_id: 1, default_address: 'secret' },
  },
}
const item = {
  error: null,
  data: { itemid: 26342199389, shopid: 59763733, name: 'WARDAH Serum Spray', price: 4100000000, price_max: 22356000000,
    sold: 28731, historical_sold: 780701, liked_count: 74591, cmt_count: 269834, stock: 4710, discount: '51%', shop_location: '',
    item_rating: { rating_star: 4.94, rating_count: [269835, 1, 2, 3, 4, 5] } },
}

test('parsePdp reads price, rating, location and shop, never the account', () => {
  const r = R.parsePdp(pdp)
  assert.equal(r.item_id, '26342199389')
  assert.equal(r.shop_id, '59763733')
  assert.equal(r.price, 129000)
  assert.equal(r.price_max, 497730)
  assert.equal(r.sold_total, null)
  assert.equal(r.sold_text, '10RB+')
  assert.equal(r.seller, 'Wardah Official Shop')
  assert.equal(r.location, 'KOTA YOGYAKARTA')
  assert.equal(r.category, 'Serum')
  assert.equal(r.official, true)
  assert.ok(!JSON.stringify(r).includes('secret'))
  assert.equal(R.parsePdp({ error: 90309999, data: null }), null)
})

test('parseItemGet reads the exact sold numbers; mergeProduct prefers them', () => {
  const i = R.parseItemGet(item)
  assert.equal(i.sold_month, 28731)
  assert.equal(i.sold_total, 780701)
  assert.equal(i.discount, 51)
  assert.equal(i.rating_count, 269835)
  assert.equal(i.location, null) // empty in item/get
  const m = R.mergeProduct(R.parsePdp(pdp), i)
  assert.equal(m.sold_month, 28731)
  assert.equal(m.price, 41000)
  assert.equal(m.location, 'KOTA YOGYAKARTA') // kept from the page answer
  assert.equal(m.seller, 'Wardah Official Shop')
  assert.equal(m.revenue_month, 28731 * 41000)
  assert.equal(R.mergeProduct(null, null), null)
  assert.equal(R.mergeProduct(R.parsePdp(pdp), null).sold_month, undefined)
})

test('refusal names what Shopee said', () => {
  assert.equal(R.refusal(item), null)
  assert.equal(R.refusal({ error: 90309999, error_msg: 'blocked' }), 'blocked')
  assert.equal(R.refusal(null), 'no answer')
})

const sdir = path.join(__dirname, '..', 'samples')
const sPdp = path.join(sdir, 'pdp_get_pc.json')
const sItem = path.join(sdir, 'item_get.json')
test('product samples parse', { skip: !(fs.existsSync(sPdp) && fs.existsSync(sItem)) }, () => {
  const a = R.parsePdp(JSON.parse(fs.readFileSync(sPdp, 'utf8')))
  const b = R.parseItemGet(JSON.parse(fs.readFileSync(sItem, 'utf8')))
  assert.ok(a.price > 0 && a.seller && a.rating > 4)
  assert.ok(b.sold_month > 0 && b.sold_total >= b.sold_month)
})
