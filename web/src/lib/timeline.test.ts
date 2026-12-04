import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from './timeline.ts'

const w = (i: number, text: string, s: number, e: number): T.TLWord => ({ i, w: text, s, e, kept: true })
const W = [w(0, 'tubuh.', 9.0, 9.4), w(1, 'cara', 10.0, 10.3), w(2, 'minumnya', 10.4, 10.9), w(3, 'tinggal', 12.0, 12.3)]

test('cut words removes them and the pause up to the neighbours', () =>
  assert.deepEqual(T.cutWords([[0, 20]], W, 1, 2, 30), [[0, 9.48], [11.92, 20]]))
test('restore words puts them back with padding', () =>
  assert.deepEqual(T.restoreWords([[0, 9.5], [12, 20]], W, 1, 1, 30), [[0, 9.5], [9.92, 10.38], [12, 20]]))
test('drag edge into the neighbour merges', () =>
  assert.deepEqual(T.dragEdge([[0, 5], [6, 9]], 0, 'end', 6.5, 30), [[0, 9]]))
test('same keep after drag back is unchanged', () => {
  const k = T.dragEdge(T.dragEdge([[0, 5]], 0, 'end', 4.2, 30), 0, 'end', 5.004, 30)
  assert.ok(T.sameKeep(k, [[0, 5]]))
})
test('finished time skips cuts', () => {
  assert.equal(T.toOut([[0, 5], [8, 10]], 9), 6)
  assert.equal(T.toOut([[0, 5], [8, 10]], 6), null)
})
test('playback jumps over a cut, plays a cut it starts in, stops at the end', () => {
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 5.01, false), { seek: 8, inCutMode: false })
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 6, true), { inCutMode: true })
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 8.1, true), { inCutMode: false })
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 10.01, false), { stop: true, inCutMode: false })
})
test('undo and redo', () => {
  const h = new T.History([[0, 5]]); h.push([[0, 4]])
  assert.deepEqual(h.undo(), [[0, 5]]); assert.deepEqual(h.redo(), [[0, 4]]); assert.equal(h.canRedo(), false)
})
test('frames and snapping', () => {
  assert.equal(T.toFrame(1.017, 30), 1.0333333333333334)
  assert.equal(T.snap(5.03, [5.0, 6.0], 0.05), 5.0)
})
test('union, subtract, outDuration, pauseEdges', () => {
  assert.deepEqual(T.union([[0, 2]], [[2, 3]]), [[0, 3]])
  assert.deepEqual(T.subtract([[0, 10]], [[2, 3]]), [[0, 2], [3, 10]])
  assert.equal(T.outDuration([[0, 5], [8, 10]]), 7)
  assert.deepEqual(T.pauseEdges([-20, -20, -50, -50, -20], 0.5), [1, 2])
})
