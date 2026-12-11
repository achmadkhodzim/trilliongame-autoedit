import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canStepForward, pickDay, stepDay } from './daybook.ts'

const now = new Date(2026, 11, 12, 15, 0).getTime() / 1000

test('back from today is yesterday', () => assert.deepEqual(stepDay({ preset: 'today' }, now, -1), { preset: 'yesterday' }))
test('back from yesterday is a custom single day', () => assert.deepEqual(stepDay({ preset: 'yesterday' }, now, -1), { preset: 'custom', start: '2026-12-10', end: '2026-12-10' }))
test('forward from today stays today', () => assert.deepEqual(stepDay({ preset: 'today' }, now, 1), { preset: 'today' }))
test('forward from the day before yesterday is yesterday', () => assert.deepEqual(stepDay({ preset: 'custom', start: '2026-12-10', end: '2026-12-10' }, now, 1), { preset: 'yesterday' }))
test('a 7-day range steps from its last day', () => assert.deepEqual(stepDay({ preset: '7d' }, now, -1), { preset: 'yesterday' }))
test('cannot step forward on today', () => { assert.equal(canStepForward({ preset: 'today' }, now), false); assert.equal(canStepForward({ preset: 'yesterday' }, now), true) })
test('a bar click picks that day', () => assert.deepEqual(pickDay('2026-12-12', now), { preset: 'today' }))
