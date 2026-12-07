import assert from 'node:assert/strict'
import { test } from 'node:test'
import { daysIn, inRange, LIST_PRESETS, listRange, presetLabel, PRESETS, rangeFor, rangeLabel } from './dateRange.ts'

// Sat 6 Dec 2026, 15:30 local time
const NOW = new Date(2026, 11, 6, 15, 30).getTime() / 1000
const at = (y: number, m: number, d: number, h = 0) => new Date(y, m, d, h).getTime() / 1000

test('today and yesterday are whole local days', () => {
  assert.deepEqual(rangeFor({ preset: 'today' }, NOW), { from: at(2026, 11, 6), to: at(2026, 11, 7) })
  assert.deepEqual(rangeFor({ preset: 'yesterday' }, NOW), { from: at(2026, 11, 5), to: at(2026, 11, 6) })
})

test('last 7 and 30 days include today', () => {
  assert.deepEqual(rangeFor({ preset: '7d' }, NOW), { from: at(2026, 10, 30), to: at(2026, 11, 7) })
  assert.deepEqual(rangeFor({ preset: '30d' }, NOW), { from: at(2026, 10, 7), to: at(2026, 11, 7) })
})

test('this month starts on the 1st', () => {
  assert.deepEqual(rangeFor({ preset: 'month' }, NOW), { from: at(2026, 11, 1), to: at(2026, 11, 7) })
})

test('custom covers both end days, in either order', () => {
  const want = { from: at(2026, 10, 28), to: at(2026, 11, 3) }
  assert.deepEqual(rangeFor({ preset: 'custom', start: '2026-11-28', end: '2026-12-02' }, NOW), want)
  assert.deepEqual(rangeFor({ preset: 'custom', start: '2026-12-02', end: '2026-11-28' }, NOW), want)
})

test('custom with a missing or bad date falls back to the last 7 days', () => {
  assert.deepEqual(rangeFor({ preset: 'custom', start: '', end: '2026-12-02' }, NOW), rangeFor({ preset: '7d' }, NOW))
  assert.deepEqual(rangeFor({ preset: 'custom', start: 'x', end: 'y' }, NOW), rangeFor({ preset: '7d' }, NOW))
})

test('custom is capped at one year, keeping the end day', () => {
  const r = rangeFor({ preset: 'custom', start: '2020-01-01', end: '2026-12-02' }, NOW)
  assert.equal(r.to, at(2026, 11, 3))
  assert.equal(daysIn(r).length, 366)
})

test('inRange: from is in, to is out, missing times are out', () => {
  const r = rangeFor({ preset: 'today' }, NOW)
  assert.equal(inRange(at(2026, 11, 6), r), true)
  assert.equal(inRange(at(2026, 11, 6, 23), r), true)
  assert.equal(inRange(at(2026, 11, 7), r), false)
  assert.equal(inRange(null, r), false)
})

test('daysIn: one key per local day, oldest first', () => {
  const d = daysIn(rangeFor({ preset: '7d' }, NOW))
  assert.equal(d.length, 7)
  assert.equal(d[0].key, '2026-11-30')
  assert.equal(d[6].key, '2026-12-06')
})

test('rangeLabel names presets and spells out custom ranges', () => {
  assert.equal(rangeLabel({ preset: '7d' }, NOW, 'en'), 'Last 7 days')
  assert.equal(rangeLabel({ preset: 'today' }, NOW, 'en'), 'Today')
  assert.match(rangeLabel({ preset: 'custom', start: '2026-11-28', end: '2026-12-02' }, NOW, 'en'), /28.*2/)
})

test('rangeLabel and day labels follow the language', () => {
  assert.equal(rangeLabel({ preset: '7d' }, NOW, 'id'), '7 hari terakhir')
  assert.equal(rangeLabel({ preset: 'month' }, NOW, 'id'), 'Bulan ini')
  assert.equal(rangeLabel({ preset: 'custom', start: '2026-11-28', end: '2026-12-02' }, NOW, 'id'), '28 Nov – 2 Des')
  assert.equal(daysIn(rangeFor({ preset: 'today' }, NOW), 'id')[0].label, '6 Des')
  assert.equal(daysIn(rangeFor({ preset: 'today' }, NOW), 'en')[0].label, 'Dec 6')
})

test('listRange: all time has no bounds', () => {
  assert.equal(listRange({ preset: 'all' }, NOW), null)
})

test('listRange: other presets match rangeFor', () => {
  assert.deepEqual(listRange({ preset: 'today' }, NOW), rangeFor({ preset: 'today' }, NOW))
})

test('LIST_PRESETS leads with all; PRESETS has none', () => {
  assert.equal(LIST_PRESETS[0], 'all')
  assert.ok(!(PRESETS as string[]).includes('all'))
})

test('presetLabel for all', () => {
  assert.equal(presetLabel('all', 'en'), 'All time')
  assert.equal(presetLabel('all', 'id'), 'Semua waktu')
})
