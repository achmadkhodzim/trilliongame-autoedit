import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as C from './cutParts.ts'

// kept "oke" | cut "jadi aku" | kept "jadi aku pakai"
const w = (i: number, text: string, s: number, kept: boolean, out: number | null): C.CPWord => ({ i, w: text, s, e: s + 0.5, kept, out })
const W = [w(0, 'oke', 0, true, 0), w(1, 'jadi', 1, false, null), w(2, 'aku', 2, false, null), w(3, 'jadi', 3, true, 0.9), w(4, 'aku', 4, true, 1.9), w(5, 'pakai', 5, true, 2.9)]
const KEEP: [number, number][] = [[0, 0.9], [3, 5.9]]
const part: C.CutPart = { id: 'p', s: 1, e: 2.5, text: 'jadi aku', words: [1, 2], kind: 'restart', sub: '', reason: '' }

test('runs groups consecutive word indexes', () => assert.deepEqual(C.runs([7, 3, 4, 4]), [[3, 4], [7, 7]]))

test('nothing pending keeps the cut as it is', () => assert.deepEqual(C.applyPending(KEEP, W, [], 10), KEEP))

test('put back brings the words back', () => {
  const k = C.applyPending(KEEP, W, [{ kind: 'restore', part }], 10)
  assert.ok(k.some(([s, e]) => s <= 1 && e >= 2.5), JSON.stringify(k))
})

test('cut removes the picked words and leaves the others', () => {
  const k = C.applyPending(KEEP, W, [{ kind: 'cut', words: [4] }], 10)
  assert.ok(!k.some(([s, e]) => s < 4.25 && e > 4.25), JSON.stringify(k))
  assert.ok(k.some(([s, e]) => s <= 3.25 && e >= 3.25) && k.some(([s, e]) => s <= 5.25 && e >= 5.25))
})

test('the newest change wins', () => {
  const k = C.applyPending(KEEP, W, [{ kind: 'restore', part }, { kind: 'cut', words: [2] }], 10)
  assert.ok(k.some(([s, e]) => s <= 1.25 && e >= 1.25) && !k.some(([s, e]) => s < 2.25 && e > 2.25), JSON.stringify(k))
})

test('words near the playhead are kept words only', () =>
  assert.deepEqual(C.wordsNear(W, 1, 1).map((x) => x.i), [0, 3, 4]))

test('clip plays 2 s around the part, inside the take', () => {
  assert.deepEqual(C.clipRange(part, 10), [0, 4.5])
  assert.deepEqual(C.clipRange({ s: 9, e: 9.5 }, 10), [7, 10])
})
