import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pickIds, redoPlan, REDO_FROM, skipReason } from './bulkRedo.ts'

const J = (id: string, status: string, has_video?: boolean) => ({ id, status, has_video })

test('skipReason: running and queued edits are busy', () => {
  assert.equal(skipReason(J('a', 'running', true)), 'busy')
  assert.equal(skipReason(J('a', 'queued', false)), 'busy')
})

test('skipReason: a deleted take cannot be redone; an unknown take (old server) is tried', () => {
  assert.equal(skipReason(J('a', 'done', false)), 'noTake')
  assert.equal(skipReason(J('a', 'failed', true)), null)
  assert.equal(skipReason(J('a', 'done')), null)
})

test('skipReason: an edit still waiting for its product link is skipped', () => {
  assert.equal(skipReason(J('a', 'needs_product', true)), 'needsProduct')
})

test('redoPlan: only picked edits, in list order, split into todo and skipped with a reason', () => {
  const jobs = [J('j1', 'done', true), J('j2', 'running', true), J('j3', 'failed', true), J('j4', 'done', false), J('j5', 'canceled', true)]
  const p = redoPlan(jobs, new Set(['j4', 'j3', 'j2', 'j1']))
  assert.deepEqual(p.todo.map((j) => j.id), ['j1', 'j3'])
  assert.deepEqual(p.skipped.map((s) => [s.job.id, s.why]), [['j2', 'busy'], ['j4', 'noTake']])
})

test('redoPlan: picked ids not in the list (filtered away) are ignored', () => {
  const p = redoPlan([J('j1', 'done', true)], new Set(['j1', 'gone']))
  assert.deepEqual(p.todo.map((j) => j.id), ['j1'])
  assert.equal(p.skipped.length, 0)
})

test('pickIds: adds and drops without touching the old set', () => {
  const cur = new Set(['a'])
  assert.deepEqual([...pickIds(cur, ['b', 'c'], true)].sort(), ['a', 'b', 'c'])
  assert.deepEqual([...pickIds(cur, ['a'], false)], [])
  assert.deepEqual([...cur], ['a'])
})

test('REDO_FROM: the same steps as one edit\'s menu', () => {
  assert.deepEqual(REDO_FROM, { rerender: 'edl', everything: 'transcribe' })
})
