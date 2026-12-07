import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as C from './cutParts.ts'

// kept "oke" | cut "jadi aku" | kept "jadi aku pakai"
const w = (i: number, text: string, s: number, kept: boolean, out: number | null): C.CPWord => ({ i, w: text, s, e: s + 0.5, kept, out })
const W = [w(0, 'oke', 0, true, 0), w(1, 'jadi', 1, false, null), w(2, 'aku', 2, false, null), w(3, 'jadi', 3, true, 0.9), w(4, 'aku', 4, true, 1.9), w(5, 'pakai', 5, true, 2.9)]
const KEEP: [number, number][] = [[0, 0.9], [3, 5.9]]
const part: C.CutPart = { id: 'p', s: 1, e: 2.5, text: 'jadi aku', words: [1, 2], kind: 'restart', sub: '', reason: '', by: 'rule', rule: '', verdict: null }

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

test('context gives the words around a part', () => {
  const c = C.context(W, [1, 2], 2)
  assert.deepEqual(c.before.map((x) => x.w), ['oke'])
  assert.deepEqual(c.after.map((x) => x.w), ['jadi', 'aku'])
  assert.deepEqual(C.context(W, []), { before: [], after: [] })
})

test('outAt finds the place in the finished video', () => {
  assert.equal(C.outAt(W, [1, 2]), 0.9) // a cut: where it joins, at the next kept word
  assert.equal(C.outAt(W, [4]), 1.9) // kept words: their own start
  const tail = [w(0, 'oke', 0, true, 0), w(1, 'dah', 1, false, null)]
  assert.equal(C.outAt(tail, [1]), 0.5) // a cut at the end: after the last kept word
  assert.equal(C.outAt(W, []), null)
})

test('verdictItems sends only what was judged now', () => {
  const u: C.UnsurePart = { id: 'u', s: 3, e: 4.5, text: 'jadi aku', words: [3, 4], kind: 'blooper', reason: '', verdict: null }
  const items = C.verdictItems([part], [u], new Map([['p', 'right'], ['u', 'wrong']]))
  assert.deepEqual(items, [
    { src: [1, 2.5], text: 'jadi aku', kind: 'restart', by: 'rule', origin: 'cut', verdict: 'right' },
    { src: [3, 4.5], text: 'jadi aku', kind: 'blooper', by: 'ai', origin: 'unsure', verdict: 'wrong' },
  ])
  assert.deepEqual(C.verdictItems([part], [u], new Map()), [])
})

test('groupParts puts cuts that meet at one join together, people last', () => {
  // kept "oke" | cut "jadi" (hand) "aku" (AI) | kept "jadi aku pakai" | cut "x" at the end
  const ws = [w(0, 'oke', 0, true, 0), w(1, 'jadi', 1, false, null), w(2, 'aku', 2, false, null),
    w(3, 'jadi', 3, true, 0.9), w(4, 'pakai', 4, true, 1.4), w(5, 'x', 5, false, null)]
  const mk = (id: string, i: number, by: C.CutPart['by']): C.CutPart => ({ ...part, id, s: i, e: i + 0.5, words: [i], by })
  const g = C.groupParts(ws, [mk('c', 5, 'rule'), mk('a', 1, 'human'), mk('b', 2, 'ai')])
  assert.deepEqual(g.map((x) => [x.at, x.s, x.e, x.parts.map((p) => p.id)]), [[0.9, 1, 2.5, ['b', 'a']], [1.9, 5, 5.5, ['c']]])
})
