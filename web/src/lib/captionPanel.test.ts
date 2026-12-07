import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SocialInfo, UploadVideo } from './api.ts'
import { anyPending, captionSource, copyPayload, counterText, isOverLimit } from './captionPanel.ts'

const cap = (source: 'ai' | 'template', text = 'Halo\nCek keranjang kiri bawah ya!\n#a') => ({ body: 'Halo', hashtags: ['#a'], text, source })
const info = (over: Partial<SocialInfo> = {}): SocialInfo => ({ platforms: {}, model: null, mode: null, pending: false, ...over })

test('source chip shows AI model, Template, writing, or none', () => {
  assert.deepEqual(captionSource(info({ platforms: { tiktok: cap('ai') }, model: 'sonnet' }), 'tiktok'), { kind: 'ai', model: 'sonnet' })
  assert.deepEqual(captionSource(info({ platforms: { tiktok: cap('template') } }), 'tiktok'), { kind: 'template' })
  assert.deepEqual(captionSource(info({ platforms: { tiktok: cap('ai') }, model: 'sonnet', pending: true }), 'tiktok'), { kind: 'making' })
  assert.deepEqual(captionSource(info(), 'shopee'), { kind: 'none' })
  assert.deepEqual(captionSource(info({ pending: true }), 'shopee'), { kind: 'making' })
})

test('counter shows body length over the limit, with spaces', () => {
  const text = `${'a'.repeat(118)}\nCek keranjang kiri bawah ya!\n#x`
  assert.equal(counterText(text, 'tiktok'), '118 / 150')
  assert.equal(counterText(text, 'shopee'), '150 / 150') // whole caption: 118 + CTA line + "#x"
  assert.equal(isOverLimit(text, 'tiktok'), false)
  assert.equal(isOverLimit(`${'a'.repeat(151)}\n#x`, 'tiktok'), true)
  assert.equal(isOverLimit(`${'a'.repeat(150)}\n#x`, 'tiktok'), false)
})

test('the copied payload is the edited text for that platform', () => {
  assert.deepEqual(copyPayload('tiktok', 'edited text'), { platform: 'tiktok', text: 'edited text' })
})

test('anyPending is true when one video is writing', () => {
  const v = (pending: boolean) => ({ social: info({ pending }) }) as UploadVideo
  assert.equal(anyPending([v(false), v(true)]), true)
  assert.equal(anyPending([v(false)]), false)
  assert.equal(anyPending([]), false)
  assert.equal(anyPending(undefined), false)
})

test('Shopee counts the whole caption, hashtags included', () => {
  const tail = '\nCek keranjang kiri bawah ya!\n#serum #rekomendasiserum'
  const fits = 'a'.repeat(150 - tail.length) + tail
  assert.equal(counterText(fits, 'shopee'), '150 / 150')
  assert.equal(isOverLimit(fits, 'shopee'), false)
  assert.equal(isOverLimit('a' + fits, 'shopee'), true)
})
