import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountTargets } from './jobAccounts.ts'

const J = (id: string, account_id: string | null) => ({ id, account_id })
const jobs = [J('j1', null), J('j2', 'A0001'), J('j3', 'A0002'), J('j4', null), J('j5', 'A0002')]

test('accountTargets: by default only videos with no account change', () => {
  const t = accountTargets(jobs, 'A0001', false)
  assert.deepEqual(t.todo.map((j) => j.id), ['j1', 'j4'])
  assert.equal(t.moving, 0)
})

test('accountTargets: opting in also moves videos under another account, and counts them', () => {
  const t = accountTargets(jobs, 'A0001', true)
  assert.deepEqual(t.todo.map((j) => j.id), ['j1', 'j3', 'j4', 'j5'])
  assert.equal(t.moving, 2)
})

test('accountTargets: nothing without an account picked', () => {
  assert.deepEqual(accountTargets(jobs, '', true), { todo: [], moving: 0 })
})
