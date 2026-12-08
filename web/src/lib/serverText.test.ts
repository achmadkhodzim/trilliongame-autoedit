import assert from 'node:assert/strict'
import { test } from 'node:test'
import { messages } from '../i18n/index.ts'
import { errorText, eventText } from './serverText.ts'

const ev = (kind: string | null, params: Record<string, unknown> = {}) => ({ kind, params, title: 'EN title', body: 'EN body' })

test('events are worded in the reader language', () => {
  assert.deepEqual(eventText(ev('edit_done', { label: 'IMG_1 · Rider Vest' }), 'id'), { title: 'Edit selesai', body: 'IMG_1 · Rider Vest' })
  assert.deepEqual(eventText(ev('edit_done', { label: 'IMG_1' }), 'en'), { title: 'Edit done', body: 'IMG_1' })
  assert.deepEqual(eventText(ev('edit_failed', { label: 'IMG_1', error: 'out of memory' }), 'id'), { title: 'Edit gagal', body: 'IMG_1 — out of memory' })
  assert.equal(eventText(ev('edit_failed', { label: 'IMG_1', error: '' }), 'en').body, 'IMG_1')
  assert.equal(eventText(ev('needs_product', { label: 'IMG_1' }), 'id').body, 'IMG_1 — tempel link Shopee-nya')
  assert.equal(eventText(ev('test'), 'id').title, 'Notifikasi tes')
  assert.equal(eventText(ev('title_ready', { name: 'Rider Vest' }), 'id').body, 'Rider Vest — pilih satu')
  assert.equal(eventText(ev('product_added', { name: 'Vest', incomplete: true }), 'en').body, 'Vest — name or photo missing')
  assert.equal(eventText(ev('product_added', { name: 'Vest', incomplete: false }), 'en').body, 'Vest')
})

test('redo note: none, unknown, and a count', () => {
  assert.equal(eventText(ev('note_read', { label: 'IMG_1', fixes: 0 }), 'en').body, 'IMG_1 — no fixes found — open it to see why')
  assert.equal(eventText(ev('note_read', { label: 'IMG_1', fixes: -1 }), 'id').body, 'IMG_1 — perbaikan siap dicek')
  assert.equal(eventText(ev('note_read', { label: 'IMG_1', fixes: 1 }), 'en').body, 'IMG_1 — 1 fix ready to check')
  assert.equal(eventText(ev('note_read', { label: 'IMG_1', fixes: 3 }), 'id').body, 'IMG_1 — 3 perbaikan siap dicek')
})

test('old rows and unknown kinds keep the server English', () => {
  assert.deepEqual(eventText(ev(null), 'id'), { title: 'EN title', body: 'EN body' })
  assert.deepEqual(eventText({ title: 'Old', body: '' }, 'id'), { title: 'Old', body: '' })
  assert.deepEqual(eventText(ev('from_the_future'), 'id'), { title: 'EN title', body: 'EN body' })
})

test('errors by code, with params, else the detail', () => {
  assert.equal(errorText('keep_owner', {}, 'Keep at least one active owner', 'id'), 'Harus ada minimal satu owner aktif')
  assert.equal(errorText('wrong_login', {}, 'x', 'en'), 'Wrong username or password')
  assert.equal(errorText('password_short', { min: 8 }, 'x', 'id'), 'Password minimal 8 karakter')
  assert.equal(errorText('too_many_seller_links', { n: 6, platform: 'shopee' }, 'x', 'id'), 'Maksimal 6 link seller shopee')
  assert.equal(errorText('link_reported', { n: 1 }, 'x', 'en'), 'This link is on 1 upload report; turn it off instead')
  assert.equal(errorText(undefined, undefined, 'job is running', 'id'), 'job is running')
  assert.equal(errorText('not_a_code_yet', {}, 'server text', 'id'), 'server text')
  assert.equal(errorText('toString', {}, 'server text', 'id'), 'server text')
})

test('every error string that takes params has its param names listed', () => {
  for (const [code, v] of Object.entries(messages.en.errors)) {
    if (typeof v !== 'function') continue
    const out = errorText(code, { role: 'R', min: 3, name: 'N', error: 'E', platform: 'P', n: 2 }, 'fallback', 'en')
    assert.ok(!out.includes('undefined') && !out.includes('NaN'), `${code}: ${out}`)
    assert.notEqual(out, 'fallback', code)
  }
})

test('new takes and products saved from Shopee research', () => {
  assert.deepEqual(eventText(ev('new_takes', { account: 'riztyautama', n: 1, names: 'IMG_6351' }), 'id'), { title: 'Take baru di riztyautama', body: 'IMG_6351' })
  assert.equal(eventText(ev('new_takes', { account: null, n: 3, names: 'A, B, C' }), 'en').title, '3 new takes in input/')
  assert.equal(eventText(ev('research_saved', { name: 'Rider Vest', warning: '' }), 'id').title, 'Produk tersimpan dari Shopee')
  assert.equal(eventText(ev('research_saved', { name: 'Rider Vest', warning: 'no photo' }), 'en').body, 'no photo')
  assert.deepEqual(eventText(ev('research_failed', { item_id: '123', error: 'timeout' }), 'id'), { title: 'Gagal menyimpan produk', body: '123 — timeout' })
})

test('product details read: the listing title and the numbers read, not just the product name', () => {
  const read = { name: 'Rider Vest', title: 'Rompi Rider Vest XL', incomplete: false,
    stats: { price: 41000, sold_month: 28731, sold_total: 780701, rating: 4.9 } }
  assert.deepEqual(eventText(ev('product_read', read), 'id'), {
    title: 'Detail produk terbaca',
    body: 'Rompi Rider Vest XL — Rp41.000 · 28.731 terjual/bln · 780.701 terjual · ★ 4.9' })
  assert.equal(eventText(ev('product_read', { name: 'Rider Vest', incomplete: false }), 'en').body, 'Rider Vest') // older rows
  assert.equal(eventText(ev('product_read', { name: 'Vest', title: null, incomplete: true, stats: { price: 5000 } }), 'en').body,
    'Vest — Rp5.000 — name or photo missing')
})
