import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeFilterCount, bestDay, busiestHours, monthSpan, pctBands, PERIOD_PRESETS, rankRates, readPeriod, spanMonth, spanWindow, MAX_SPAN_DAYS, dayRange, hourStats, periodDays, shortNum, signedPct, pctTier, dateShape, dayChoice, deltaPct, heatmapFits, helperGap, monthBounds, monthDays, monthCells, monthOfCsv, monthStats, shiftMonth, l2Options, PCT_PRESETS, pctText, ratePct, rateNumber, axisLabelSet, pctParam, parsePctParam, productLink, rpShort, searchProducts, searchStores, sortRows, STATUSES, storeProducts, summaryUrl, targetValue,
  type ProductRow, type StoreRow,
} from './commission.ts'

test('rpShort: Indonesian and English short rupiah', () => {
  assert.equal(rpShort(30538180, 'id'), 'Rp30,5 jt')
  assert.equal(rpShort(10000, 'id'), 'Rp10 rb')
  assert.equal(rpShort(161800, 'id'), 'Rp161,8 rb')
  assert.equal(rpShort(1200000000, 'id'), 'Rp1,2 M')
  assert.equal(rpShort(950, 'id'), 'Rp950')
  assert.equal(rpShort(0, 'id'), 'Rp0')
  assert.equal(rpShort(30538180, 'en'), 'Rp30.5M')
  assert.equal(rpShort(161800, 'en'), 'Rp161.8k')
  assert.equal(rpShort(1200000000, 'en'), 'Rp1.2B')
})

test('pctText: one decimal, comma in Indonesian, no trailing zero', () => {
  assert.equal(pctText(13.5, 'id'), '13,5%')
  assert.equal(pctText(18, 'id'), '18%')
  assert.equal(pctText(13.5, 'en'), '13.5%')
  assert.equal(pctText(18, 'en'), '18%')
})

test('deltaPct: change against the previous period', () => {
  assert.equal(deltaPct(120, 100), 20)
  assert.equal(deltaPct(1, 0), null)
  assert.equal(deltaPct(1, null), null)
  assert.equal(deltaPct(1, undefined), null)
})

test('summaryUrl: omits empty values, mine only when matched', () => {
  assert.equal(summaryUrl({ source: 'A', range: null, mine: true }, false), '/api/commission/summary?source=A')
  assert.match(summaryUrl({ source: 'A', range: null, mine: true }, true), /mine=1/)
  assert.match(summaryUrl({ source: 'A', range: null, pct: { min: 15 } }, true), /pct_min=15$/)
  assert.match(summaryUrl({ source: 'A', range: null, pct: { min: 0.01, lt: 10 } }, true), /pct_min=0.01&pct_lt=10/)
  assert.match(summaryUrl({ source: 'A', range: null, pct: { min: 2.5, max: 2.5 } }, true), /pct_min=2.5&pct_max=2.5/)
  assert.match(summaryUrl({ source: 'A', range: { from: 1, to: 2 } }, true), /since=1&until=2/)
  const u = summaryUrl({ source: 'A', range: null, shop_id: '', l1: 'Beauty', channel: 'live', buyer: 'new' }, true)
  assert.doesNotMatch(u, /shop_id/)
  assert.match(u, /l1=Beauty/)
  assert.match(u, /channel=live/)
  assert.match(u, /buyer=new/)
})

test('PCT_PRESETS: all plus four bands with no gaps', () => {
  assert.deepEqual(PCT_PRESETS.map((p) => p.key), ['all', 'p0', 'u10', 'p10_15', 'p15'])
  assert.deepEqual(PCT_PRESETS.map((p) => p.filter), [
    null, { min: 0, max: 0 }, { min: 0.01, lt: 10 }, { min: 10, lt: 15 }, { min: 15 },
  ])
})

test('ratePct: the exact rate, id-ID style, no trailing zeros', () => {
  assert.equal(ratePct(18, 'id'), '18%')
  assert.equal(ratePct(2.5, 'id'), '2,5%')
  assert.equal(ratePct(3.95, 'id'), '3,95%')
  assert.equal(ratePct(22.01, 'id'), '22,01%')
  assert.equal(ratePct(10.5, 'id'), '10,5%')
  assert.equal(ratePct(0, 'id'), '0%')
  assert.equal(ratePct(2.5, 'en'), '2.5%')
  assert.equal(ratePct(9.32, 'en'), '9.32%')
})

test('rateNumber: the rate without the percent sign', () => {
  assert.equal(rateNumber(2.5, 'id'), '2,5')
  assert.equal(rateNumber(22.01, 'id'), '22,01')
  assert.equal(rateNumber(18, 'en'), '18')
})

test('axisLabelSet: every bar up to 12, else the top 6 by sales plus first and last', () => {
  const few = Array.from({ length: 12 }, (_, i) => ({ sales: i }))
  assert.equal(axisLabelSet(few, 1000).size, 12)
  assert.equal(axisLabelSet([], 1000).size, 0)
  const sales = Array.from({ length: 27 }, (_, i) => (i === 10 ? 1000 : i === 20 ? 900 : i === 5 ? 800 : i === 6 ? 700 : i === 7 ? 600 : i === 8 ? 500 : 1))
  const got = axisLabelSet(sales.map((s) => ({ sales: s })), 1000)
  assert.deepEqual([...got].sort((x, y) => x - y), [0, 5, 6, 7, 8, 10, 20, 26])
})

test('axisLabelSet: no two kept labels are closer than the width allows', () => {
  const rows = Array.from({ length: 27 }, (_, i) => ({ sales: i === 17 ? 900 : i === 18 ? 800 : i === 19 ? 700 : i === 6 ? 600 : 1 }))
  for (const w of [300, 200, undefined]) {
    const got = [...axisLabelSet(rows, w)].sort((a, b) => a - b)
    const gap = Math.ceil((27 * 28) / (w ?? 280))
    for (let k = 1; k < got.length; k++) assert.ok(got[k] - got[k - 1] >= gap, `w=${w}: ${got}`)
    assert.ok(got.includes(0) && got.includes(26) && got.includes(17))
  }
})

test('pctParam and parsePctParam round-trip presets and exact rates', () => {
  for (const p of PCT_PRESETS) assert.deepEqual(parsePctParam(pctParam(p.filter)), p.filter ?? undefined)
  assert.equal(pctParam({ min: 2.5, max: 2.5 }), '2.5')
  assert.deepEqual(parsePctParam('2.5'), { min: 2.5, max: 2.5 })
  assert.equal(pctParam(null), null)
  assert.equal(parsePctParam(null), undefined)
  assert.equal(parsePctParam('junk'), undefined)
})

test('parsePctParam: old links (a-b) map to the new bands or an exact rate', () => {
  assert.deepEqual(parsePctParam('0-0'), { min: 0, max: 0 })
  assert.deepEqual(parsePctParam('1-9'), { min: 0.01, lt: 10 })
  assert.deepEqual(parsePctParam('10-14'), { min: 10, lt: 15 })
  assert.deepEqual(parsePctParam('15-100'), { min: 15 })
  assert.deepEqual(parsePctParam('18-18'), { min: 18, max: 18 })
  assert.equal(parsePctParam('3-7'), undefined)
})

const row = (item_id: string, shop_id: string, commission: number) =>
  ({ item_id, shop_id, commission }) as ProductRow

test('storeProducts: one store, commission high to low', () => {
  const rows = [row('a', 's1', 5), row('b', 's2', 99), row('c', 's1', 50)]
  assert.deepEqual(storeProducts(rows, 's1').map((r) => r.item_id), ['c', 'a'])
  assert.deepEqual(storeProducts(rows, 'nope'), [])
})

test('targetValue: the upload target field', () => {
  assert.equal(targetValue({ kind: 'new', name: 'Akun Live' }), 'new:Akun Live')
  assert.equal(targetValue({ kind: 'account', id: 'A1' }), 'account:A1')
  assert.equal(targetValue({ kind: 'source', id: 'CS1' }), 'source:CS1')
  assert.equal(targetValue({ kind: 'peek' }), 'peek')
})

test('searchProducts / searchStores: case-insensitive on name and store', () => {
  const p = [{ name: 'Lip Cream', store: 'Wardah' }, { name: 'Foundation', store: 'Heura Shop' }] as ProductRow[]
  assert.equal(searchProducts(p, '  heura ').length, 1)
  assert.equal(searchProducts(p, 'LIP').length, 1)
  assert.equal(searchProducts(p, '').length, 2)
  const s = [{ name: 'Wardah', type: 'Star' }, { name: 'Heura', type: 'Mall' }] as StoreRow[]
  assert.deepEqual(searchStores(s, 'mall').map((x) => x.name), ['Heura'])
})

test('sortRows: numbers and text, either way, ties keep their order, input untouched', () => {
  const r = [{ n: 'b', v: 2 }, { n: 'a', v: 9 }, { n: 'c', v: 2 }]
  assert.deepEqual(sortRows(r, (x) => x.v, 'desc').map((x) => x.n), ['a', 'b', 'c'])
  assert.deepEqual(sortRows(r, (x) => x.v, 'asc').map((x) => x.n), ['b', 'c', 'a'])
  assert.deepEqual(sortRows(r, (x) => x.n, 'asc').map((x) => x.n), ['a', 'b', 'c'])
  assert.deepEqual(r.map((x) => x.n), ['b', 'a', 'c'])
  assert.deepEqual(sortRows([{ v: null }, { v: 1 }], (x) => x.v, 'desc').map((x) => x.v), [1, null])
})

test('helperGap: the helper rate when it differs from the report rate', () => {
  assert.equal(helperGap({ helper_pct: 11 }, 18), 11)
  assert.equal(helperGap({ helper_pct: 11.4 }, 11), 11.4)
  assert.equal(helperGap({ helper_pct: 11 }, 11), null)
  assert.equal(helperGap({ helper_pct: 2.5 }, 2.5), null)
  assert.equal(helperGap({ helper_pct: null }, 11), null)
  assert.equal(helperGap(null, 11), null)
})

test('productLink: the Shopee product URL that goes to the import queue', () => {
  assert.equal(productLink({ shop_id: '12', item_id: '34' }), 'https://shopee.co.id/product/12/34')
})

test('STATUSES: the four report statuses', () => {
  assert.deepEqual([...STATUSES], ['pending', 'completed', 'unpaid', 'cancelled'])
})

test('l2Options: only under a picked L1, empty when none or unknown', () => {
  const f = { stores: [], l1: ['A', 'B'], l2: { A: ['a1', 'a2'], B: ['b1'] }, offers: [] }
  assert.deepEqual(l2Options(f, 'A'), ['a1', 'a2'])
  assert.deepEqual(l2Options(f, undefined), [])
  assert.deepEqual(l2Options(f, 'Z'), [])
})

test('monthBounds: since is the first midnight, until the first second of the next month (exclusive)', () => {
  const dec = monthBounds(2026, 11)
  assert.equal(dec.since, new Date(2026, 11, 1).getTime() / 1000)
  assert.equal(dec.until, new Date(2027, 0, 1).getTime() / 1000)
  const feb = monthBounds(2027, 1)
  assert.equal(feb.since, new Date(2027, 1, 1).getTime() / 1000)
  assert.equal(feb.until, new Date(2027, 2, 1).getTime() / 1000)
})

test('monthCells: Monday-first grid with leading blanks', () => {
  const dec = monthCells(2026, 11) // 1 Dec 2026 is a Tuesday
  assert.equal(dec.blanks, 1)
  assert.equal(dec.days.length, 31)
  assert.equal(dec.days[0], '2026-12-01')
  assert.equal(dec.days[30], '2026-12-31')
  assert.equal(monthCells(2027, 1).days.length, 28)
  assert.equal(monthCells(2027, 1).blanks, 0) // 1 Feb 2027 is a Monday
  assert.equal(monthCells(2026, 9).blanks, 3) // 1 Oct 2026 is a Thursday
  assert.equal(monthCells(2027, 7).blanks, 6) // 1 Aug 2027 is a Sunday
})

test('shiftMonth wraps the year; monthOfDate reads a CSV time', () => {
  assert.deepEqual(shiftMonth({ year: 2026, month: 11 }, 1), { year: 2027, month: 0 })
  assert.deepEqual(shiftMonth({ year: 2026, month: 0 }, -1), { year: 2025, month: 11 })
  assert.deepEqual(monthOfCsv('2026-12-12 23:59:59'), { year: 2026, month: 11 })
  assert.equal(monthOfCsv(null), null)
})

const pt = (key: string, commission: number, orders: number) => ({ key, sales: commission * 10, commission, orders })

test('bestDay: the day with the most commission, null when no day has orders', () => {
  assert.equal(bestDay([pt('2026-12-01', 5, 1), pt('2026-12-02', 9, 2), pt('2026-12-03', 0, 0)])?.key, '2026-12-02')
  assert.equal(bestDay([pt('2026-12-01', 0, 0)]), null)
  assert.equal(bestDay([]), null)
})

test('monthStats: totals, and the average skips days without orders', () => {
  const s = monthStats([pt('2026-12-01', 6, 2), pt('2026-12-02', 0, 0), pt('2026-12-03', 12, 3)])
  assert.equal(s.commission, 18)
  assert.equal(s.orders, 5)
  assert.equal(s.activeDays, 2)
  assert.equal(s.perDay, 9)
  assert.equal(monthStats([]).perDay, 0)
})

test('daySlug: a single day as a custom range choice; dateShape tells day, month or span', () => {
  assert.deepEqual(dayChoice('2026-12-05'), { preset: 'custom', start: '2026-12-05', end: '2026-12-05' })
  assert.equal(dateShape(new Date(2026, 11, 12), new Date(2026, 11, 12)), 'day')
  assert.equal(dateShape(new Date(2026, 11, 1), new Date(2026, 11, 12)), 'month')
  assert.equal(dateShape(new Date(2026, 10, 28), new Date(2026, 11, 3)), 'span')
})

test('the per-hour chart shows from 2 days on, however long (it keeps 24 bars)', () => {
  assert.equal(heatmapFits(1), false)
  assert.equal(heatmapFits(2), true)
  assert.equal(heatmapFits(90), true)
})

test('monthDays: the daily points of the month, a single active day keeps its own date', () => {
  const dec = { year: 2026, month: 11 }
  const tiles = { orders: 7, sales: 70, commission: 7 }
  const days = { unit: 'day' as const, points: [pt('2026-12-01', 1, 1), pt('2026-12-02', 2, 2)] }
  assert.equal(monthDays({ series: days }, dec).length, 2)
  // one active day that is neither the source's first nor last day
  const one = { unit: 'day' as const, points: [pt('2026-12-09', 7, 7)] }
  assert.deepEqual(monthDays({ series: one }, dec).map((p) => [p.key, p.commission, p.orders]), [['2026-12-09', 7, 7]])
  assert.deepEqual(monthDays({ series: { unit: 'day', points: [] } }, dec), [])
  assert.deepEqual(monthDays({ series: one }, { year: 2026, month: 10 }), [])
})

test('summaryUrl asks for daily points only when told to', () => {
  assert.ok(summaryUrl({ source: 's', range: null, unit: 'day' }, false).includes('unit=day'))
  assert.ok(!summaryUrl({ source: 's', range: null }, false).includes('unit'))
})

test('activeFilterCount counts each narrowing filter once (not the source, range or unit)', () => {
  const base = { source: 's', range: null }
  assert.equal(activeFilterCount(base), 0)
  assert.equal(activeFilterCount({ ...base, unit: 'day' }), 0)
  assert.equal(activeFilterCount({ ...base, pct: { min: 0.01, lt: 10 }, channel: 'live' }), 2)
  assert.equal(activeFilterCount({ ...base, l1: 'A', l2: 'B', mine: true }), 3)
  assert.equal(activeFilterCount({ ...base, shop_id: '1', status: 'pending', offer: 'x', buyer: 'new', mine: false }), 4)
})

test('pctTier: red under 6%, yellow 6-12%, green above 12%', () => {
  assert.equal(pctTier(0), 'bad')
  assert.equal(pctTier(5), 'bad')
  assert.equal(pctTier(5.3), 'bad')
  assert.equal(pctTier(6), 'warn')
  assert.equal(pctTier(9.32), 'warn')
  assert.equal(pctTier(12), 'warn')
  assert.equal(pctTier(12.01), 'ok')
  assert.equal(pctTier(22.01), 'ok')
})

test('periodDays: presets count back from the last day in the file', () => {
  const last = '2026-12-13'
  assert.deepEqual(periodDays({ preset: 'last' }, last), { start: '2026-12-13', end: '2026-12-13' })
  assert.deepEqual(periodDays({ preset: '7d' }, last), { start: '2026-12-07', end: '2026-12-13' })
  assert.deepEqual(periodDays({ preset: '15d' }, last), { start: '2026-11-29', end: '2026-12-13' })
  assert.deepEqual(periodDays({ preset: '30d' }, last), { start: '2026-11-14', end: '2026-12-13' })
})

test('readPeriod: a saved period comes back; nothing, junk or the old "all" open 30 days', () => {
  assert.deepEqual(readPeriod('{"preset":"7d"}'), { preset: '7d' })
  assert.deepEqual(readPeriod('{"preset":"custom","start":"2026-11-01","end":"2026-11-30"}'), { preset: 'custom', start: '2026-11-01', end: '2026-11-30' })
  assert.deepEqual(readPeriod('{"preset":"all"}'), { preset: '30d' })
  assert.deepEqual(readPeriod(null), { preset: '30d' })
  assert.deepEqual(readPeriod('nope'), { preset: '30d' })
  assert.equal(PERIOD_PRESETS.includes('all' as never), false)
})

test('periodDays: a picked span keeps its days, swapped when picked backwards', () => {
  assert.deepEqual(periodDays({ preset: 'custom', start: '2026-11-30', end: '2026-11-12' }, '2026-12-13'), { start: '2026-11-12', end: '2026-11-30' })
  assert.deepEqual(periodDays({ preset: 'custom', start: 'nope' }, '2026-12-13'), { start: '2026-12-13', end: '2026-12-13' })
})

test('dayRange: whole local days, the end day included', () => {
  const r = dayRange({ start: '2026-12-12', end: '2026-12-13' })
  assert.equal(r.from, new Date(2026, 11, 12).getTime() / 1000)
  assert.equal(r.to, new Date(2026, 11, 14).getTime() / 1000)
})

test('shortNum: Shopee-style short numbers', () => {
  assert.equal(shortNum(479, 'id'), '479')
  assert.equal(shortNum(15800, 'id'), '15,8RB')
  assert.equal(shortNum(58100000, 'id'), '58,1JT')
  assert.equal(shortNum(1200000000, 'id'), '1,2M')
  assert.equal(shortNum(416700, 'en'), '416.7K')
})

test('signedPct: change with two decimals and a sign', () => {
  assert.equal(signedPct(-66.1342, 'id'), '-66,13%')
  assert.equal(signedPct(15.97, 'en'), '+15.97%')
  assert.equal(signedPct(0, 'id'), '0,00%')
})

test('hourStats: the usual day per hour is the median, so one promo day cannot take over', () => {
  // 12 Dec is a Saturday; the other four days are weekdays
  const days = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']
  const cells = [
    { day: '2026-12-08', hour: 12, orders: 8 },
    { day: '2026-12-09', hour: 12, orders: 10 },
    { day: '2026-12-10', hour: 12, orders: 9 },
    { day: '2026-12-11', hour: 12, orders: 11 },
    { day: '2026-12-12', hour: 0, orders: 228 },
  ]
  const s = hourStats(cells, days, 'all')
  assert.equal(s.length, 24)
  assert.equal(s[0].typical, 0) // the promo hour: 0 on four of five days
  assert.equal(s[0].total, 228)
  assert.deepEqual(s[0].peak, { day: '2026-12-12', orders: 228 })
  assert.equal(s[12].typical, 9) // 0, 8, 9, 10, 11
  assert.equal(s[12].days, 5)
  assert.equal(s[5].peak, null)
})

test('hourStats: weekdays and weekends pick their own days; an even count takes the middle two', () => {
  const days = ['2026-12-11', '2026-12-12', '2026-12-13'] // Fri, Sat, Sun
  const cells = [{ day: '2026-12-12', hour: 20, orders: 4 }, { day: '2026-12-13', hour: 20, orders: 7 }]
  assert.equal(hourStats(cells, days, 'weekend')[20].typical, 5.5)
  assert.equal(hourStats(cells, days, 'weekday')[20].typical, 0)
  assert.equal(hourStats(cells, days, 'weekday')[20].days, 1)
})

test('busiestHours: highest usual count first, totals break ties, empty hours never count', () => {
  const s = Array.from({ length: 24 }, (_, hour) => ({ hour, typical: 0, total: 0, peak: null, days: 3 }))
  s[12] = { ...s[12], typical: 9, total: 30 }
  s[20] = { ...s[20], typical: 9, total: 40 }
  s[8] = { ...s[8], typical: 2, total: 6 }
  assert.deepEqual(busiestHours(s, 3), [20, 12, 8])
  assert.deepEqual(busiestHours(s.map((x) => ({ ...x, typical: 0 })), 3), [])
})

const G = (pct: number, sales: number, commission: number) => ({ pct, sales, commission, items: 1, stores: 1 })

test('pctBands: the three owner bands with their share, by commission or by sales', () => {
  const groups = [G(5, 1000, 50), G(11, 3000, 330), G(12, 1000, 120), G(17, 2000, 340)]
  const c = pctBands(groups, 'commission')
  assert.deepEqual(c.map((b) => [b.tier, b.value]), [['bad', 50], ['warn', 450], ['ok', 340]])
  assert.equal(Math.round(c[1].share * 1000), Math.round((450 / 840) * 1000))
  const s = pctBands(groups, 'sales')
  assert.deepEqual(s.map((b) => b.value), [1000, 4000, 2000])
  assert.deepEqual(pctBands([], 'sales').map((b) => b.share), [0, 0, 0])
})

test('rankRates: biggest first, the rate breaks ties, rates with nothing on that measure go last', () => {
  const groups = [G(0, 5000, 0), G(11, 3000, 330), G(17, 2000, 340), G(9, 1000, 330)]
  assert.deepEqual(rankRates(groups, 'commission').map((g) => g.pct), [17, 9, 11, 0])
  assert.deepEqual(rankRates(groups, 'sales').map((g) => g.pct), [0, 11, 17, 9])
})

test('monthSpan: a whole month, cut at the last day in the file; later months give nothing', () => {
  assert.deepEqual(monthSpan({ year: 2026, month: 10 }, '2026-12-13'), { start: '2026-11-01', end: '2026-11-30' })
  assert.deepEqual(monthSpan({ year: 2026, month: 11 }, '2026-12-13'), { start: '2026-12-01', end: '2026-12-13' })
  assert.deepEqual(monthSpan({ year: 2024, month: 1 }, '2026-12-13'), { start: '2024-02-01', end: '2024-02-29' })
  assert.equal(monthSpan({ year: 2027, month: 0 }, '2026-12-13'), null)
})

test('spanMonth: which month a span is, if it is exactly one', () => {
  assert.deepEqual(spanMonth({ start: '2026-11-01', end: '2026-11-30' }, '2026-12-13'), { year: 2026, month: 10 })
  assert.deepEqual(spanMonth({ start: '2026-12-01', end: '2026-12-13' }, '2026-12-13'), { year: 2026, month: 11 })
  assert.equal(spanMonth({ start: '2026-11-02', end: '2026-11-30' }, '2026-12-13'), null)
  assert.equal(spanMonth({ start: '2026-12-01', end: '2026-12-10' }, '2026-12-13'), null)
})

test('spanWindow: after the first tap only 90 days either way (and not past the file) can end the span', () => {
  assert.deepEqual(spanWindow('2026-12-13', '2026-12-13'), { min: '2026-09-15', max: '2026-12-13' })
  assert.deepEqual(spanWindow('2026-06-01', '2026-12-13'), { min: '2026-03-04', max: '2026-08-29' })
})

test('periodDays: a saved span longer than 90 days keeps its last 90', () => {
  assert.deepEqual(periodDays({ preset: 'custom', start: '2024-01-01', end: '2026-12-13' }, '2026-12-13'), { start: '2026-09-15', end: '2026-12-13' })
  assert.deepEqual(periodDays({ preset: 'custom', start: '2026-09-15', end: '2026-12-13' }, '2026-12-13'), { start: '2026-09-15', end: '2026-12-13' })
})
