const { test } = require('node:test')
const assert = require('node:assert/strict')
const { num, rp, rpShort, pct, pctTier, dateText, listedText, offerCells } = require('../research/format.js')

// 2023-01-28 10:00 WIB (UTC+7)
const JAN28_2023 = Date.UTC(2023, 0, 28, 3) / 1000
const at = (y, m, d, h = 12) => Date.UTC(y, m - 1, d, h - 7) // ms for that WIB time

test('num groups digits the id-ID way', () => {
  assert.equal(num(0), '0')
  assert.equal(num(999), '999')
  assert.equal(num(1000), '1.000')
  assert.equal(num(9513277), '9.513.277')
  assert.equal(num(28724981000), '28.724.981.000')
  assert.equal(num(-1234), '-1.234')
  assert.equal(num(1234.6), '1.235')
  assert.equal(num(null), '–')
  assert.equal(num(undefined), '–')
  assert.equal(num(NaN), '–')
  assert.equal(num('12'), '–')
})

test('rp and pct', () => {
  assert.equal(rp(47464), 'Rp 47.464')
  assert.equal(rp(0), 'Rp 0')
  assert.equal(rp(null), '–')
  assert.equal(pct(17), '17%')
  assert.equal(pct(7.5), '7,5%')
  assert.equal(pct(null), '–')
})

test('dateText uses WIB and Indonesian month names', () => {
  assert.equal(dateText(JAN28_2023 * 1000), '28 Jan 2023')
  assert.equal(dateText(Date.UTC(2023, 4, 31, 18)), '1 Jun 2023') // 01:00 WIB next day
  assert.equal(dateText(at(2024, 8, 17)), '17 Agu 2024')
  assert.equal(dateText(at(2024, 5, 2)), '2 Mei 2024')
  assert.equal(dateText(at(2024, 10, 2)), '2 Okt 2024')
  assert.equal(dateText(at(2024, 12, 25)), '25 Des 2024')
  assert.equal(dateText(null), '–')
})

test('listedText: whole years, months for younger listings', () => {
  assert.equal(listedText(JAN28_2023, at(2026, 12, 7)), '3 tahun · 28 Jan 2023')
  assert.equal(listedText(JAN28_2023, at(2026, 1, 28)), '3 tahun · 28 Jan 2023') // the anniversary itself
  assert.equal(listedText(JAN28_2023, at(2026, 1, 27)), '2 tahun · 28 Jan 2023') // one day short
  assert.equal(listedText(JAN28_2023, at(2024, 1, 28)), '1 tahun · 28 Jan 2023')
  assert.equal(listedText(JAN28_2023, at(2024, 1, 27)), '11 bulan · 28 Jan 2023')
  assert.equal(listedText(JAN28_2023, at(2023, 3, 1)), '1 bulan · 28 Jan 2023')
  assert.equal(listedText(JAN28_2023, at(2023, 2, 27)), '< 1 bulan · 28 Jan 2023')
  assert.equal(listedText(JAN28_2023, at(2023, 1, 28, 11)), '< 1 bulan · 28 Jan 2023')
  assert.equal(listedText(JAN28_2023, at(2020, 1, 1)), '< 1 bulan · 28 Jan 2023') // clock behind: never negative
  assert.equal(listedText(null, at(2026, 12, 7)), '–')
  assert.equal(listedText(0, at(2026, 12, 7)), '–')
})

test('offerCells: unread, no offer, failed, read', () => {
  const dash = { state: 'unread', creators: '–', commission: '–', pct: '–', tier: '' }
  assert.deepEqual(offerCells({ item_id: '1' }), dash)
  assert.deepEqual(offerCells(null), dash)
  assert.deepEqual(offerCells({ offer_at: 5, no_offer: true }),
    { state: 'none', creators: 'Tidak ada offer', commission: '', pct: '', tier: '' })
  assert.deepEqual(offerCells({ offer_failed_at: 9 }),
    { state: 'failed', creators: 'Gagal dibaca', commission: '', pct: '', tier: '' })
  assert.deepEqual(offerCells({ offer_at: 5, offer_failed_at: 9, creators: 3, commission: 100, commission_pct: 5 }),
    { state: 'failed', creators: 'Gagal dibaca', commission: '', pct: '', tier: '' })
  assert.deepEqual(offerCells({ offer_at: 9, offer_failed_at: 5, creators: 1200, commission: 47464, commission_pct: 17 }),
    { state: 'read', creators: '1.200', commission: 'Rp 47.464', pct: '17%', tier: 'ok' })
  assert.deepEqual(offerCells({ offer_at: 9, creators: null, commission: 47464, commission_pct: null }),
    { state: 'read', creators: '–', commission: 'Rp 47.464', pct: '–', tier: '' })
})

test('rpShort keeps one decimal and the Indonesian unit', () => {
  assert.equal(rpShort(558398000), 'Rp558,4jt')
  assert.equal(rpShort(42500000), 'Rp42,5jt')
  assert.equal(rpShort(1000000), 'Rp1jt')
  assert.equal(rpShort(1234567890), 'Rp1,2M')
  assert.equal(rpShort(1250000000000), 'Rp1.250M')
  assert.equal(rpShort(850000), 'Rp850rb')
  assert.equal(rpShort(999960), 'Rp1jt')
  assert.equal(rpShort(999990000), 'Rp1M')
  assert.equal(rpShort(999), 'Rp999')
  assert.equal(rpShort(500), 'Rp500')
  assert.equal(rpShort(0), 'Rp0')
  assert.equal(rpShort(null), '–')
})

test('pctTier: the dashboard bands, red under 6%, yellow 6-12%, green above 12%', () => {
  assert.equal(pctTier(5.99), 'bad')
  assert.equal(pctTier(6), 'warn')
  assert.equal(pctTier(12), 'warn')
  assert.equal(pctTier(12.5), 'ok')
  assert.equal(pctTier(null), '')
})

test('offerCells carries the commission band of a read offer', () => {
  const now = Date.now() / 1000
  assert.equal(offerCells({ offer_at: now, commission_pct: 17, commission: 5000, creators: 3 }).tier, 'ok')
  assert.equal(offerCells({ offer_at: now, commission_pct: 4 }).tier, 'bad')
  assert.equal(offerCells({}).tier, '')
})
