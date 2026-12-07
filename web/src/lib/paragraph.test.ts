import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { CPWord, CutPart, UnsurePart } from './cutParts.ts'
import * as P from './paragraph.ts'

const w = (i: number, text: string, s: number, kept: boolean): CPWord => ({ i, w: text, s, e: s + 0.3, kept, out: kept ? s : null })
const part = (id: string, words: number[], by: CutPart['by'] = 'rule', kind = 'restart'): CutPart => ({
  id, s: words[0], e: words[words.length - 1] + 0.3, text: '', words, kind, sub: '', reason: '', by, rule: '', verdict: null,
})

// img-6303: "sudah | aku tuh suka" where the opening "aku" of the kept retry was cut, then a
// 9.7 s pause, a filler "eh" cut, and an AI-unsure clause still in the video
const W = [w(0, 'sudah', 0, false), w(1, 'aku', 1, false), w(2, 'tuh', 2, true), w(3, 'suka', 3, true),
  w(4, 'eh', 13, false), w(5, 'gimana', 14, true), w(6, 'sih', 15, true)]
const KEEP: [number, number][] = [[2, 3.3], [14, 15.3]]

test('paragraph keeps every word in order, cut parts as one span each', () => {
  const u: UnsurePart = { id: 'u1', s: 14, e: 15.3, text: 'gimana sih', words: [5, 6], kind: 'crew', reason: '', verdict: null }
  const toks = P.paragraph({ words: W, parts: [part('r', [0]), part('t', [1], 'rule', 'other')], unsure: [u], keep: KEEP })
  assert.deepEqual(toks.map((x) => x.t === 'part' ? `[${x.part.id}:${x.words.map((y) => y.w).join(' ')}]`
    : x.t === 'filler' ? `(${x.words.map((y) => y.w).join(' ')})`
      : x.t === 'pause' ? `<${x.sec}>` : x.unsure ? `${x.w.w}?` : x.w.w), [
    '[r:sudah]', '[t:aku]', 'tuh', 'suka', '<9.7>', '(eh)', 'gimana?', 'sih?'])
})

test('a short removed gap gets no pause chip', () => {
  const toks = P.paragraph({ words: [w(0, 'a', 0, true), w(1, 'b', 2, true)], parts: [], unsure: [], keep: [[0, 0.3], [2, 2.3]] })
  assert.equal(toks.some((x) => x.t === 'pause'), false)
})

test('partLook colours a part', () => {
  assert.equal(P.partLook(part('a', [0]), null, false), 'unjudged')
  assert.equal(P.partLook(part('a', [0]), 'right', false), 'right')
  assert.equal(P.partLook(part('a', [0]), 'wrong', true), 'back')
  assert.equal(P.partLook(part('a', [0], 'human'), null, false), 'mine')
})

test('keptBetween takes kept words either way round', () => {
  assert.deepEqual(P.keptBetween(W, 6, 1), [2, 3, 5, 6])
  assert.deepEqual(P.keptBetween(W, 3, 3), [3])
})

test('nextUnjudged moves on and wraps, skipping people and judged cuts', () => {
  const ps = [part('a', [0]), part('b', [1], 'human'), part('c', [4]), part('d', [5])]
  const v = (p: CutPart) => (p.id === 'd' ? 'right' : null)
  assert.equal(P.nextUnjudged(ps, v, 'a')?.id, 'c')
  assert.equal(P.nextUnjudged(ps, v, 'c')?.id, 'a')
  assert.equal(P.nextUnjudged(ps, () => 'right', 'a'), null)
})

test('counts for the header', () => {
  const ps = [part('a', [0]), part('h', [1, 2], 'human')]
  const c = P.counts(ps, [], () => null, [{ kind: 'cut', words: [5, 6] }], new Set())
  assert.deepEqual(c, { ai: 1, open: 1, mine: 4 })
})

test('takeClock uses the reader decimal mark', () => {
  assert.equal(P.takeClock(52.44, 'id'), '0:52,4')
  assert.equal(P.takeClock(125.0, 'en'), '2:05.0')
})

test('wordAt finds the word being said in the finished video', () => {
  // kept: tuh (out 2), suka (out 3), gimana (out 14), sih (out 15)
  assert.equal(P.wordAt(W, 0), null)
  assert.equal(P.wordAt(W, 2.1), 2)
  assert.equal(P.wordAt(W, 3.9), 3, 'between words: the last one started')
  assert.equal(P.wordAt(W, 14), 5)
  assert.equal(P.wordAt(W, 99), 6)
})

test('wordAtTake finds any word, cut or kept, at a time in the take', () => {
  assert.equal(P.wordAtTake(W, -1), null, 'before the first word')
  assert.equal(P.wordAtTake(W, 1.1), 1)
  assert.equal(P.wordAtTake(W, 1.5), 1, 'in a gap the last word stays lit (no flicker)')
  assert.equal(P.wordAtTake(W, 13.2), 4)
})

test('jumped lists the cut parts between two words the video joins', () => {
  const parts = [part('r', [0]), part('t', [1]), part('f', [4])]
  assert.deepEqual(P.jumped(parts, 3, 5), ['f'])
  assert.deepEqual(P.jumped(parts, 2, 3), [])
  assert.deepEqual(P.jumped(parts, null, 2), [])
})
