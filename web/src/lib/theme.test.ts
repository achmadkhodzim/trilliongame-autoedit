import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flipped, parsePref, resolveTheme } from './theme.ts'

test('"device" follows the phone or PC setting', () => {
  assert.equal(resolveTheme('device', true), 'dark')
  assert.equal(resolveTheme('device', false), 'light')
})

test('a chosen mode wins over the device setting', () => {
  assert.equal(resolveTheme('light', true), 'light')
  assert.equal(resolveTheme('dark', false), 'dark')
})

test('an unknown or missing stored value means "device"', () => {
  assert.equal(parsePref(null), 'device')
  assert.equal(parsePref('purple'), 'device')
  assert.equal(parsePref('dark'), 'dark')
  assert.equal(parsePref('light'), 'light')
})

test('the top-bar button flips to the other mode', () => {
  assert.equal(flipped('light'), 'dark')
  assert.equal(flipped('dark'), 'light')
})
