import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProductLink } from './api.ts'
import { linkPlatform, splitLinks } from './links.ts'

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
