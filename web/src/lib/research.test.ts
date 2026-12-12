import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResearchLink } from './api.ts'
import { commissionRp, DEFAULT_FILTER, DEFAULT_SORT, isStale, loadState, matches, parseNum, pickedShown, potential, sortRows, STALE_DAYS, trend, untapped } from './research.ts'

const NOW = 1_800_000_000
const DAY = 86400

function row(over: Partial<ResearchLink> = {}): ResearchLink {
  return {
    id: 'L0001', product_id: 'P0001', product_name: 'Vest', platform: 'shopee', url: 'https://shopee.co.id/product/1/101',
    seller: 'HEURA', item_id: '101', shop_id: '1', active: true, created: 1, image: null, item_title: 'Rider Vest',
    stats: { sold_month: 2000, commission: 5000, commission_pct: 10, price: 50000, creators: 40, rating: 4.8 },
    stats_at: NOW - DAY, prev_sold_month: null, prev_at: null, videos: 0, posts: 0, last_post: null, task: null,
    ...over,
  }
}

test('commission in rupiah, or price × percentage when only the percentage is known', () => {
  assert.equal(commissionRp(row()), 5000)
  assert.equal(commissionRp(row({ stats: { price: 27919, commission_pct: 17 } })), 4746)
  assert.equal(commissionRp(row({ stats: { commission: 900, no_offer: true } })), null)
  assert.equal(commissionRp(row({ stats: null })), null)
})

test('potential is commission × sold a month; none without both or with no offer', () => {
  assert.equal(potential(row()), 10_000_000)
  assert.equal(potential(row({ stats: { price: 10000, commission_pct: 10, sold_month: 3 } })), 3000)
  assert.equal(potential(row({ stats: { commission: 5000 } })), null)
  assert.equal(potential(row({ stats: { commission: 5000, sold_month: 9, no_offer: true } })), null)
})

test('trend against the earlier reading', () => {
  assert.equal(trend(row()), null)
  assert.deepEqual(trend(row({ prev_sold_month: 1600 })), { delta: 400, pct: 25 })
  assert.deepEqual(trend(row({ prev_sold_month: 0 })), { delta: 2000, pct: null })
  assert.equal(trend(row({ stats: null, prev_sold_month: 5 })), null)
})

test('numbers are stale after seven days; no numbers is not stale', () => {
  assert.equal(STALE_DAYS, 7)
  assert.equal(isStale(row({ stats_at: NOW - 7 * DAY }), NOW), false)
  assert.equal(isStale(row({ stats_at: NOW - 7 * DAY - 1 }), NOW), true)
  assert.equal(isStale(row({ stats_at: null }), NOW), false)
})

test('criteria combine: sold a month at least 2000 and at least one video', () => {
  const f = { ...DEFAULT_FILTER, soldMin: 2000, videosMin: 1 }
  assert.equal(matches(row({ videos: 1 }), f, NOW), true)
  assert.equal(matches(row({ videos: 0 }), f, NOW), false)
  assert.equal(matches(row({ videos: 3, stats: { sold_month: 1999 } }), f, NOW), false)
})

test('a number filter leaves out links without that number; an empty filter keeps them', () => {
  const tiktok = row({ platform: 'tiktok', stats: null, item_id: null, stats_at: null })
  assert.equal(matches(tiktok, DEFAULT_FILTER, NOW), true)
  assert.equal(matches(tiktok, { ...DEFAULT_FILTER, soldMin: 1 }, NOW), false)
  assert.equal(matches(tiktok, { ...DEFAULT_FILTER, videosMax: 0 }, NOW), true)
  assert.equal(matches(tiktok, { ...DEFAULT_FILTER, freshOnly: true }, NOW), false)
})

test('each filter', () => {
  const r = row()
  const f = DEFAULT_FILTER
  assert.equal(matches(r, { ...f, pctMin: 11 }, NOW), false)
  assert.equal(matches(r, { ...f, commissionMin: 5000 }, NOW), true)
  assert.equal(matches(r, { ...f, creatorsMax: 39 }, NOW), false)
  assert.equal(matches(r, { ...f, priceMin: 50001 }, NOW), false)
  assert.equal(matches(r, { ...f, priceMax: 50000 }, NOW), true)
  assert.equal(matches(r, { ...f, ratingMin: 4.9 }, NOW), false)
  assert.equal(matches(r, { ...f, platform: 'tiktok' }, NOW), false)
  assert.equal(matches(row({ active: false }), f, NOW), false)
  assert.equal(matches(row({ active: false }), { ...f, activeOnly: false }, NOW), true)
  assert.equal(matches(row({ stats_at: NOW - 30 * DAY }), { ...f, freshOnly: true }, NOW), false)
  assert.equal(matches(r, { ...f, q: 'heura' }, NOW), true)
  assert.equal(matches(r, { ...f, q: 'vest' }, NOW), true)
  assert.equal(matches(r, { ...f, q: '101' }, NOW), true)
  assert.equal(matches(r, { ...f, q: 'zzz' }, NOW), false)
})

test('sort keeps links without the number last, both ways', () => {
  const a = row({ id: 'A', stats: { sold_month: 10 } })
  const b = row({ id: 'B', stats: { sold_month: 30 } })
  const none = row({ id: 'N', stats: null })
  assert.deepEqual(sortRows([a, none, b], { by: 'sold_month', dir: 'desc' }).map((r) => r.id), ['B', 'A', 'N'])
  assert.deepEqual(sortRows([a, none, b], { by: 'sold_month', dir: 'asc' }).map((r) => r.id), ['A', 'B', 'N'])
  assert.deepEqual(sortRows([row({ id: 'X', videos: 2 }), row({ id: 'Y', videos: 0 })], { by: 'videos', dir: 'asc' }).map((r) => r.id), ['Y', 'X'])
  assert.deepEqual(DEFAULT_SORT, { by: 'sold_month', dir: 'desc' })
})

test('untapped: never used, by potential', () => {
  const s = untapped({ ...DEFAULT_FILTER, soldMin: 2000, videosMin: 2 })
  assert.equal(s.filter.videosMax, 0)
  assert.equal(s.filter.videosMin, null)
  assert.equal(s.filter.soldMin, 2000)
  assert.deepEqual(s.sort, { by: 'potential', dir: 'desc' })
})

test('saved state falls back to defaults when broken', () => {
  assert.deepEqual(loadState(null), { filter: DEFAULT_FILTER, sort: DEFAULT_SORT })
  assert.deepEqual(loadState('garbage'), { filter: DEFAULT_FILTER, sort: DEFAULT_SORT })
  assert.deepEqual(loadState('{"filter":{"soldMin":"x","videosMax":0,"platform":"mars"},"sort":{"by":"nope","dir":"up"}}'),
    { filter: { ...DEFAULT_FILTER, videosMax: 0 }, sort: DEFAULT_SORT })
  assert.deepEqual(loadState(JSON.stringify({ filter: { ...DEFAULT_FILTER, soldMin: 2000 }, sort: { by: 'potential', dir: 'asc' } })),
    { filter: { ...DEFAULT_FILTER, soldMin: 2000 }, sort: { by: 'potential', dir: 'asc' } })
})

test('typed numbers: dots group thousands in whole numbers, a comma or dot is the decimal point otherwise', () => {
  assert.equal(parseNum('2.000', false), 2000)
  assert.equal(parseNum('2,000', false), 2000)
  assert.equal(parseNum(' 15000 ', false), 15000)
  assert.equal(parseNum('4,5', true), 4.5)
  assert.equal(parseNum('4.5', true), 4.5)
  assert.equal(parseNum('', false), null)
  assert.equal(parseNum('abc', true), null)
})

test('tasks go only to picked links still shown and on', () => {
  const rows = [row({ id: 'A' }), row({ id: 'B', active: false }), row({ id: 'C' })]
  assert.deepEqual(pickedShown(rows, new Set(['A', 'B', 'Z'])), ['A'])
  assert.deepEqual(pickedShown(rows, new Set()), [])
})
