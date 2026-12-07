const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const R = require('../research/parse.js')
const { parseSearch, parseOffer, rupiah, percent, itemIdFromHref, shopFromAnswer, shopForPage } = R

test('parseSearch reads exact counts and computes revenue', () => {
  const [r] = parseSearch({ items: [{ itemid: 1835009883, shopid: 62582411, adsid: null,
    item_card_displayed_asset: { name: 'MAYBELLINE Superstay', shop_location: 'Semarang', image: 'img1' },
    item_data: { liked_count: 688965, ctime: 1547440567, shop_data: { shop_name: 'Maybelline Indonesia Official Store' },
      item_rating: { rating_star: 4.9029 },
      item_card_display_price: { price: 9310000000 },
      item_card_display_sold_count: { historical_sold_count: 9513277, monthly_sold_count: 308539, monthly_sold_count_text: '1RB+ Terjual/Bln' } } }] })
  assert.deepEqual([r.item_id, r.price, r.sold_month, r.revenue_month, r.is_ad], ['1835009883', 93100, 308539, 308539 * 93100, false])
  assert.equal(r.seller, 'Maybelline Indonesia Official Store')
  assert.equal(r.image, 'img1')
  assert.equal(r.listed_at, 1547440567)
  assert.equal(r.location, 'Semarang')
  assert.equal(r.sold_total, 9513277)
  assert.equal(r.likes, 688965)
})
test('parseSearch skips entries without ids and keeps nulls', () => {
  const rows = parseSearch({ items: [{ item_data: null }, { itemid: 5, shopid: 6, item_data: null }] })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].revenue_month, null)
  assert.equal(rows[0].image, null)
})
test('parseSearch image falls back to item_data', () => {
  const rows = parseSearch({ items: [{ itemid: 5, shopid: 6, item_data: { images: ['a', 'b'] } }] })
  assert.equal(rows[0].image, 'a')
})
test('parseOffer reads creators and commission', () => {
  const o = parseOffer({ code: 0, data: { item_id: '43874202159', commission: 'Rp47.464', affiliate_promoted_last_7days: '409',
    commission_rate: { max_commission_rate: '17%' }, batch_item_for_item_card_full: { shop_name: 'Cilubaa Grosir' } } })
  assert.deepEqual(o, { item_id: '43874202159', creators: 409, commission: 47464, commission_pct: 17, seller: 'Cilubaa Grosir', no_offer: false })
})
test('parseOffer handles no offer and comma decimals', () => {
  assert.equal(parseOffer({ code: 1, data: null }).no_offer, true)
  assert.equal(percent('9,5%'), 9.5)
  assert.equal(percent('9.5%'), 9.5)
  assert.equal(rupiah('Rp1.234.567'), 1234567)
  assert.equal(rupiah('Rp 5.036'), 5036)
  assert.equal(rupiah('abc'), null)
  assert.equal(percent('x'), null)
  assert.equal(percent(undefined), null)
})
test('parseOffer coerces numeric item_id', () => {
  assert.equal(parseOffer({ code: 0, data: { item_id: 12 } }).item_id, '12')
})
test('itemIdFromHref reads both link styles', () => {
  assert.deepEqual(itemIdFromHref('/Some-Name-i.1346168602.29911708676?sp_atk=x'), { shop_id: '1346168602', item_id: '29911708676' })
  assert.deepEqual(itemIdFromHref('https://shopee.co.id/product/9/111'), { shop_id: '9', item_id: '111' })
  assert.equal(itemIdFromHref('/nothing'), null)
})

const sdir = path.join(__dirname, '..', 'samples')
const sSearch = path.join(sdir, 'search_items.json')
const sOffer = path.join(sdir, 'product_offer.json')
test('samples parse', { skip: !(fs.existsSync(sSearch) && fs.existsSync(sOffer)) }, () => {
  const rows = parseSearch(JSON.parse(fs.readFileSync(sSearch, 'utf8')))
  assert.equal(rows.length, 59)
  assert.ok(rows.every((r) => typeof r.sold_month === 'number'))
  const o = parseOffer(JSON.parse(fs.readFileSync(sOffer, 'utf8')))
  assert.deepEqual([o.commission, o.commission_pct, o.creators], [47464, 17, 409])
})
test('parseOffer blank creators is null', () => {
  assert.equal(parseOffer({ code: 0, data: { item_id: '1', affiliate_promoted_last_7days: ' ' } }).creators, null)
  assert.equal(parseOffer({ code: 0, data: { item_id: '1', affiliate_promoted_last_7days: '0' } }).creators, 0)
})

test('shopFromAnswer reads the shop id and the username asked for', () => {
  assert.deepEqual(shopFromAnswer({ data: { shopid: 1346168602, account: { username: 'merahjingga' } } }),
    { shop_id: '1346168602', username: 'merahjingga' })
  assert.deepEqual(shopFromAnswer({ data: { shopid: 5 } }, '/api/v4/shop/get_shop_base?entry_point=x&username=Toko.Ku&version=1'),
    { shop_id: '5', username: 'Toko.Ku' })
  assert.deepEqual(shopFromAnswer({ data: { shop_id: '7' } }, 'not a url at all %%'), { shop_id: '7', username: null })
  assert.equal(shopFromAnswer({ data: { shopid: 'abc' } }), null)
  assert.equal(shopFromAnswer({ error: 4 }), null)
  assert.equal(shopFromAnswer(null), null)
})

test('shopForPage: /shop/<id>, a username page with its answer, never /search or a product', () => {
  const shop = { shop_id: '1346168602', username: 'MerahJingga' }
  assert.equal(shopForPage('/shop/1346168602', null), '1346168602')
  assert.equal(shopForPage('/shop/1346168602/', null), '1346168602')
  assert.equal(shopForPage('/shop/1346168602/search', null), '1346168602')
  assert.equal(shopForPage('/shop/1346168602/followers', null), null)
  assert.equal(shopForPage('/merahjingga', shop), '1346168602') // username case differs
  assert.equal(shopForPage('/merahjingga', null), null) // no answer yet
  assert.equal(shopForPage('/someoneelse', shop), null) // the answer of the shop before
  assert.equal(shopForPage('/search', shop), null)
  assert.equal(shopForPage('/GM-Lip-Cream-i.1346168602.29911708676', shop), null)
  assert.equal(shopForPage('/product/1346168602/29911708676', shop), null)
  assert.equal(shopForPage('/', shop), null)
  assert.equal(shopForPage('/merahjingga', { shop_id: '1', username: null }), null)
})

test('mergeShop: an answer without a username keeps the one known for that shop', () => {
  const base = { shop_id: '39943822', username: 'cozme' }
  const tab = { shop_id: '39943822', username: null } // get_shop_tab, after get_shop_base_v2
  assert.deepEqual(R.mergeShop(base, tab), base)
  assert.equal(R.shopForPage('/cozme', R.mergeShop(base, tab)), '39943822')
  assert.deepEqual(R.mergeShop(base, { shop_id: '5', username: null }), { shop_id: '5', username: null }) // another shop
  assert.deepEqual(R.mergeShop(base, { shop_id: '5', username: 'lain' }), { shop_id: '5', username: 'lain' })
  assert.deepEqual(R.mergeShop(null, tab), tab)
  assert.deepEqual(R.mergeShop(base, null), base)
})

test('categoryResearchUrl: a plain category page points at its sorted-by-sales form', () => {
  const cat = R.categoryResearchUrl
  assert.equal(cat('/Kipas-USB-cat.11044458.11044514.11044516', ''),
    'https://shopee.co.id/Kipas-USB-cat.11044458.11044514.11044516?page=0&sortBy=sales')
  assert.equal(cat('/Handphone-Tablet-Aksesoris-cat.11044458.11044514/', '?page=2'),
    'https://shopee.co.id/Handphone-Tablet-Aksesoris-cat.11044458.11044514?page=0&sortBy=sales')
  assert.equal(cat('/Handphone-Tablet-Aksesoris-cat.11044458.11044514', '?page=0&sortBy=sales'), null) // already there
  assert.equal(cat('/Handphone-Tablet-Aksesoris-cat.11044458.11044514', '?sortBy=ctime'), null) // sorted another way
  assert.equal(cat('/search', '?keyword=kipas'), null)
  assert.equal(cat('/Kipas-Angin-i.1346168602.29911708676', ''), null) // a product page
  assert.equal(cat('/cozme', ''), null)
})

test('isResearchPage: /search and sorted category pages', () => {
  const on = R.isResearchPage
  assert.equal(on('/search', '?keyword=kipas'), true)
  assert.equal(on('/Kipas-USB-cat.11044458.11044514.11044516', '?page=0&sortBy=sales'), true)
  assert.equal(on('/Kipas-USB-cat.11044458.11044514.11044516', ''), false)
  assert.equal(on('/cozme', '?sortBy=sales'), false)
  assert.equal(on('/Kipas-Angin-i.1.2', '?sortBy=sales'), false)
  assert.equal(R.shopForPage('/Kipas-USB-cat.11044458.11044514.11044516', { shop_id: '1', username: 'Kipas-USB-cat.11044458.11044514.11044516' }), null)
})
