import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProductLink } from './api.ts'
import { msgs } from './i18n.ts'
import { accountUseText, defaultLinkSort, linkName, findProducts, linkPlatform, linkSorts, missingPicked, otherProductsOf, sortLinks, splitLinks, videoCount } from './links.ts'

test('linkPlatform tells Shopee and TikTok links apart, like the server', () => {
  assert.equal(linkPlatform('https://s.shopee.co.id/abc'), 'shopee')
  assert.equal(linkPlatform('https://shp.ee/x'), 'shopee')
  assert.equal(linkPlatform('https://vt.tiktok.com/ZS1/'), 'tiktok')
  assert.equal(linkPlatform('https://www.tiktok.com/@a/video/1'), 'tiktok')
  assert.equal(linkPlatform(' https://tiktok.com/x '), 'tiktok')
  assert.equal(linkPlatform('https://nottiktok.com/x'), null)
  assert.equal(linkPlatform('not a url'), null)
})

test('splitLinks keeps order per platform', () => {
  const l = (id: string, platform: 'shopee' | 'tiktok') => ({ id, platform }) as ProductLink
  const s = splitLinks([l('L1', 'shopee'), l('L2', 'tiktok'), l('L3', 'shopee')])
  assert.deepEqual(s.shopee.map((x) => x.id), ['L1', 'L3'])
  assert.deepEqual(s.tiktok.map((x) => x.id), ['L2'])
})

const L = (id: string, posts: number, last_post: number | null, created: number) => ({ id, posts, last_post, created }) as ProductLink
test('sortLinks', () => {
  const ls = [L('a', 2, 50, 1), L('b', 0, null, 3), L('c', 2, 90, 2)]
  assert.deepEqual(sortLinks(ls, 'fewest').map((l) => l.id), ['b', 'c', 'a'])
  assert.deepEqual(sortLinks(ls, 'most').map((l) => l.id), ['c', 'a', 'b'])
  assert.deepEqual(sortLinks(ls, 'last_used').map((l) => l.id), ['c', 'a', 'b'])
  assert.deepEqual(sortLinks(ls, 'newest').map((l) => l.id), ['b', 'c', 'a'])
  assert.deepEqual(ls.map((l) => l.id), ['a', 'b', 'c']) // the input is not reordered
})

test('missingPicked: picked links not shown, with their url when another product has them', () => {
  const all = [{ id: 'L1', url: 'https://shopee.co.id/a' }, { id: 'L9', url: 'https://shopee.co.id/moved' }] as ProductLink[]
  assert.deepEqual(missingPicked(['L1', 'L9', 'L7'], ['L1', 'L2'], all), [
    { id: 'L9', url: 'https://shopee.co.id/moved' },
    { id: 'L7', url: null },
  ])
  assert.deepEqual(missingPicked(['L1'], ['L1'], all), [])
})

test('videoCount and linkSorts follow the language', () => {
  assert.equal(videoCount(3, msgs('en')), '3 videos')
  assert.equal(videoCount(1, msgs('en')), '1 video')
  assert.equal(videoCount(0, msgs('en')), 'No videos yet')
  assert.equal(videoCount(3, msgs('id')), '3 video')
  assert.equal(videoCount(undefined, msgs('id')), 'Belum ada video')
  assert.deepEqual(linkSorts(msgs('en')).map((s) => s.value), ['fewest', 'most', 'last_used', 'newest', 'commission', 'sold_month'])
  assert.equal(linkSorts(msgs('id'))[3].label, 'Terbaru')
})

test('per-account use text, most first as the server sends it', () => {
  const link = { by_account: [{ account_id: 'A1', name: 'Akun UTAMA', n: 2 }, { account_id: 'A2', name: 'Akun B', n: 1 }] }
  assert.equal(accountUseText(link), 'Akun UTAMA 2 · Akun B 1')
  assert.equal(accountUseText({}), '')
})

// OMG Lipcream (P1) and OMG Lipcream Ombre (P2): one video can carry links of both
const lk = (id: string, platform: 'shopee' | 'tiktok' = 'shopee', active = true) => ({ id, platform, active }) as ProductLink
const PRODUCTS = [
  { id: 'P1', name: 'OMG Lipcream', links: [lk('L1'), lk('L2')] },
  { id: 'P2', name: 'OMG Lipcream Ombre', links: [lk('L3'), lk('L4', 'shopee', false)] },
  { id: 'P3', name: 'Wardah Glasting', links: [lk('L5'), lk('L6', 'tiktok')] },
  { id: 'P4', name: 'OMG Matte', links: [lk('L7', 'tiktok')] },
]

test('otherProductsOf: the other products whose links a report carries, in picked order', () => {
  assert.deepEqual(otherProductsOf(['L1', 'L5', 'L3', 'L2'], 'P1', PRODUCTS), ['P3', 'P2'])
  assert.deepEqual(otherProductsOf(['L1', 'gone'], 'P1', PRODUCTS), [])
  assert.deepEqual(otherProductsOf(['L1'], null, PRODUCTS), ['P1']) // a video with no product
})

test('findProducts: by name or id, only products with an active link on the platform', () => {
  const ids = (q: string, ex: string[] = [], platform: 'shopee' | 'tiktok' = 'shopee') => findProducts(PRODUCTS, q, ex, platform).map((p) => p.id)
  assert.deepEqual(ids('omg'), ['P1', 'P2']) // P4 has no Shopee link
  assert.deepEqual(ids('omg', ['P1']), ['P2'])
  assert.deepEqual(ids('  OMBRE '), ['P2'])
  assert.deepEqual(ids('p3'), ['P3'])
  assert.deepEqual(ids('omg', [], 'tiktok'), ['P4'])
  assert.deepEqual(ids(''), [])
})

test('defaultLinkSort: Shopee reports open on most monthly sales, TikTok on fewest videos', () => {
  assert.equal(defaultLinkSort('shopee'), 'sold_month')
  assert.equal(defaultLinkSort('tiktok'), 'fewest')
})

test('linkName: a Shopee link goes by its own listing title, never the shop; TikTok by its seller', () => {
  const t = msgs('en')
  const shopee = { platform: 'shopee', seller: 'Cilubaa Store', item_id: '111', item_title: 'Rompi Rider Vest XL' } as const
  assert.equal(linkName(shopee, t), 'Rompi Rider Vest XL')
  assert.equal(linkName({ ...shopee, item_title: null }, t), 'Item 111') // title not read yet
  assert.equal(linkName({ ...shopee, item_title: null, item_id: null }, t), 'No seller')
  assert.equal(linkName({ platform: 'tiktok', seller: 'OMG Official', item_id: null }, t), 'OMG Official')
})
