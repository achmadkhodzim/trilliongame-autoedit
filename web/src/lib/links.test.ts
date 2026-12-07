import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProductLink } from './api.ts'
import { msgs } from './i18n.ts'
import { accountUseText, linkPlatform, linkSorts, missingPicked, sameAccountUses, sortLinks, splitLinks, videoCount } from './links.ts'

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

test('per-account use: text, and other videos of the same account', () => {
  const link = { by_account: [{ account_id: 'A1', name: 'Akun UTAMA', n: 2 }, { account_id: 'A2', name: 'Akun B', n: 1 }] }
  assert.equal(accountUseText(link), 'Akun UTAMA 2 · Akun B 1')
  assert.equal(accountUseText({}), '')
  assert.equal(sameAccountUses(link, 'A1', false), 2)
  assert.equal(sameAccountUses(link, 'A1', true), 1) // its own report is not "another video"
  assert.equal(sameAccountUses(link, 'A2', true), 0)
  assert.equal(sameAccountUses(link, 'A3', false), 0)
  assert.equal(sameAccountUses(link, null, false), 0)
})
