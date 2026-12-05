import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLimit } from './limits.ts'

test('empty means no limit', () => {
  assert.equal(parseLimit(''), null)
  assert.equal(parseLimit('   '), null)
})
test('whole numbers of 1 or more', () => {
  assert.equal(parseLimit('5'), 5)
  assert.equal(parseLimit(' 6 '), 6)
  assert.equal(parseLimit('12'), 12)
})
test('anything else is invalid', () => {
  for (const t of ['0', '-1', '2.5', 'abc', '1e3', '5x']) assert.equal(parseLimit(t), 'invalid', t)
})
