import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canEditProducts, canOpen, homeFor, type Role } from './roles.ts'

test('canOpen by role', () => {
  assert.equal(canOpen('talent', '/takes'), true)
  assert.equal(canOpen('talent', '/products'), false)
  assert.equal(canOpen('uploader', '/jobs/20261204-1/timeline'), true)
  assert.equal(canOpen('admin', '/jobs/x'), false)
  assert.equal(canOpen('admin', '/jobs'), true)
  assert.equal(canOpen('talent', '/jobs'), false)
  assert.equal(canOpen('admin', '/products'), true)
  assert.equal(canOpen('owner', '/members'), true)
  assert.equal(canOpen('uploader', '/members'), false)
  assert.equal(canOpen('owner', '/no-such-page'), true)
  assert.equal(canOpen('talent', '/no-such-page'), false)
})
test('everyone can open their account page', () => {
  for (const r of ['owner', 'admin', 'uploader', 'talent'] as Role[]) assert.equal(canOpen(r, '/account'), true)
})
test('canOpen ignores a query string and a trailing slash', () => {
  assert.equal(canOpen('admin', '/jobs?product=P1'), true)
  assert.equal(canOpen('uploader', '/jobs/'), true)
})
test('homeFor', () => {
  assert.deepEqual((['owner', 'admin', 'uploader', 'talent'] as Role[]).map(homeFor), ['/', '/products', '/', '/takes'])
})

test('canEditProducts: owner and admin only', () => {
  assert.equal(canEditProducts('owner'), true)
  assert.equal(canEditProducts('admin'), true)
  assert.equal(canEditProducts('uploader'), false)
  assert.equal(canEditProducts('talent'), false)
  assert.equal(canEditProducts(undefined), false)
})

test('/accounts is owner only', () => {
  assert.equal(canOpen('owner', '/accounts'), true)
  for (const r of ['admin', 'uploader', 'talent'] as Role[]) assert.equal(canOpen(r, '/accounts'), false)
})

test('/upload is for owner and uploader', () => {
  assert.equal(canOpen('owner', '/upload'), true)
  assert.equal(canOpen('uploader', '/upload'), true)
  assert.equal(canOpen('admin', '/upload'), false)
  assert.equal(canOpen('talent', '/upload'), false)
})
