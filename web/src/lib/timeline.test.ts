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
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 5.01, false, 12), { seek: 8, inCutMode: false })
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 6, true, 12), { inCutMode: true })
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 8.1, true, 12), { inCutMode: false })
  assert.deepEqual(T.playStep([[0, 5], [8, 10]], 10.01, false, 12), { stop: true, inCutMode: false })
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

test('playStep: trailing cut plays in cut mode until duration, empty keep', () => {
  const k: T.Range[] = [[0, 5], [8, 10]]
  assert.deepEqual(T.playStep(k, 11, true, 12), { inCutMode: true })
  assert.deepEqual(T.playStep(k, 12, true, 12), { stop: true, inCutMode: false })
  assert.deepEqual(T.playStep([], 3, true, 12), { inCutMode: true })
  assert.deepEqual(T.playStep([], 12, true, 12), { stop: true, inCutMode: false })
  assert.deepEqual(T.playStep([], 3, false, 12), { stop: true, inCutMode: false })
})
test('history: push after undo drops the redo tail', () => {
  const h = new T.History([[0, 5]]); h.push([[0, 4]]); h.push([[0, 3]])
  h.undo(); h.push([[0, 2]])
  assert.equal(h.canRedo(), false)
  assert.deepEqual(h.current(), [[0, 2]])
  assert.deepEqual(h.undo(), [[0, 4]])
  assert.deepEqual(h.undo(), [[0, 5]])
  assert.equal(h.undo(), null)
})
test('dragEdge start, clamping, and shrinking', () => {
  assert.deepEqual(T.dragEdge([[2, 5]], 0, 'start', 3, 30), [[3, 5]])
  assert.deepEqual(T.dragEdge([[2, 5]], 0, 'start', -1, 30), [[0, 5]])
  assert.deepEqual(T.dragEdge([[2, 5]], 0, 'end', 99, 30), [[2, 30]])
  assert.deepEqual(T.dragEdge([[2, 8]], 0, 'end', 6, 30), [[2, 6]])
})
test('cutWords on first and last word', () => {
  assert.deepEqual(T.cutWords([[0, 20]], W, 0, 0, 30), [[0, 8.92], [9.92, 20]])
  assert.deepEqual(T.cutWords([[0, 20]], W, 3, 3, 30), [[0, 10.98]])
})
test('restoreWords merges with an adjacent kept range', () => {
  assert.deepEqual(T.restoreWords([[0, 9.95], [12, 20]], W, 1, 1, 30), [[0, 10.38], [12, 20]])
})
test('sameKeep is false for a real difference', () => {
  assert.equal(T.sameKeep([[0, 5]], [[0, 5.5]]), false)
  assert.equal(T.sameKeep([[0, 5]], [[0, 5], [6, 7]]), false)
})

test('playStep: a frame time just below a keep start counts as inside it (no endless re-seek)', () => {
  const k: [number, number][] = [[0, 5], [8, 10]]
  assert.deepEqual(T.playStep(k, 7.9995, false, 12), { inCutMode: false })
  assert.deepEqual(T.playStep(k, 7.998, false, 12), { inCutMode: false })
  assert.deepEqual(T.playStep(k, 7.99, false, 12), { seek: 8, inCutMode: false })
  assert.deepEqual(T.playStep(k, 7.9995, true, 12), { inCutMode: false })
})

test('history works on any edit state', () => {
  const h = new T.History<{ n: number }>({ n: 0 }); h.push({ n: 1 })
  assert.deepEqual(h.undo(), { n: 0 }); assert.deepEqual(h.redo(), { n: 1 })
})
test('fix all finds the same kept word elsewhere, ignoring case and punctuation', () => {
  const ws = [w(0, 'Melisil,', 1, 1.4), w(1, 'bagus', 2, 2.3), { ...w(2, 'melisil', 3, 3.4), kept: false }, w(3, 'Melisil.', 4, 4.4)]
  assert.deepEqual(T.sameWordAt(ws, 0), [3])
  assert.deepEqual(T.sameWordAt(ws, 1), [])
})
test('a fixed word keeps the punctuation of the place it goes to', () => {
  assert.equal(T.keepTail('Melisil.', 'Melasyl,'), 'Melasyl.')
  assert.equal(T.keepTail('Melisil', 'Melasyl'), 'Melasyl')
  assert.equal(T.keepTail('dibawa,', 'di bawah'), 'di bawah,')
})

test('put back right after cut gives the same edit back (short pauses come back with the word)', () => {
  const ws = [w(0, 'siapkan', 60.8, 61.2), w(1, 'ini', 61.25, 61.54), w(2, 'dan', 61.74, 61.92), w(3, 'juga', 62.0, 62.4)]
  const keep: T.Range[] = [[60, 63]]
  const cut = T.cutWords(keep, ws, 2, 2, 120)
  assert.deepEqual(T.restoreWords(cut, ws, 2, 2, 120), keep)
})
test('put back does not bring back a long cut pause before the word', () => {
  const ws = [w(0, 'a', 10, 10.3), w(1, 'b', 14, 14.3), w(2, 'c', 14.4, 14.6)]
  assert.deepEqual(T.restoreWords([[0, 10.5], [14.5, 20]], ws, 1, 1, 30), [[0, 10.5], [13.92, 20]])
})

test('a range splits into kept and cut seconds', () => {
  assert.deepEqual(T.rangeParts([[0, 5], [8, 10]], [4, 9]), { kept: 2, cut: 3 })
  assert.deepEqual(T.rangeParts([[0, 5]], [1, 2]), { kept: 1, cut: 0 })
})
test('cut a range then put it back gives the same edit', () => {
  const keep: T.Range[] = [[0, 5], [8, 10]]
  const cut = T.cutRange(keep, [2, 3], 12)
  assert.deepEqual(cut, [[0, 2], [3, 5], [8, 10]])
  assert.deepEqual(T.restoreRange(cut, [2, 3], 12), keep)
  assert.deepEqual(T.restoreRange(keep, [4, 9], 12), [[0, 10]])
})
test('playhead in a kept part cuts that part on one side', () => {
  const keep: T.Range[] = [[0, 5], [8, 12]]
  assert.deepEqual(T.playheadAction(keep, 10, 'left', 20), { kind: 'cut', range: [8, 10] })
  assert.deepEqual(T.playheadAction(keep, 10, 'right', 20), { kind: 'cut', range: [10, 12] })
  assert.deepEqual(T.playheadAction(keep, 7.999, 'right', 20), { kind: 'cut', range: [8, 12] }) // a frame time just below the start
  assert.deepEqual(T.playheadAction(keep, 11.99, 'right', 20), { kind: 'cut', range: null })
})
test('playhead in a cut part puts back up to the clip on that side', () => {
  const keep: T.Range[] = [[0, 5], [8, 12]]
  assert.deepEqual(T.playheadAction(keep, 6, 'left', 20), { kind: 'add', range: [5, 6] })
  assert.deepEqual(T.playheadAction(keep, 6, 'right', 20), { kind: 'add', range: [6, 8] })
  const both = T.restoreRange(T.restoreRange(keep, [5, 6], 20), [6, 8], 20)
  assert.deepEqual(both, [[0, 12]]) // both sides close the gap: one clip
})
test('add with no clip on that side reaches the take start or end', () => {
  const keep: T.Range[] = [[2, 5], [8, 12]]
  assert.deepEqual(T.playheadAction(keep, 1, 'left', 20), { kind: 'add', range: [0, 1] })
  assert.deepEqual(T.playheadAction(keep, 15, 'right', 20), { kind: 'add', range: [15, 20] })
  assert.deepEqual(T.playheadAction(keep, 5, 'left', 20), { kind: 'cut', range: [2, 5] }) // at a clip end the left side is kept
  assert.deepEqual(T.playheadAction(keep, 20, 'right', 20), { kind: 'add', range: null }) // at the take's end
  assert.deepEqual(T.playheadAction(keep, 0, 'left', 20), { kind: 'add', range: null })
})
test('at a clip edge each side decides on its own: kept next to it cuts, cut next to it adds', () => {
  // after Add left the clip end is rounded and can sit a hair past the playhead
  assert.deepEqual(T.playheadAction([[0, 6], [8, 12]], 5.9996, 'right', 20), { kind: 'add', range: [6, 8] })
  assert.deepEqual(T.playheadAction([[0, 6], [8, 12]], 5.9996, 'left', 20), { kind: 'cut', range: [0, 6] })
  // after Add right the clip start can sit a hair before the playhead
  assert.deepEqual(T.playheadAction([[0, 5], [6, 12]], 5.9996, 'left', 20), { kind: 'add', range: [5, 6] })
  assert.deepEqual(T.playheadAction([[0, 5], [6, 12]], 5.9996, 'right', 20), { kind: 'cut', range: [6, 12] })
  // exactly on a clip start: add on the left, cut on the right
  assert.deepEqual(T.playheadAction([[0, 5], [8, 12]], 8, 'left', 20), { kind: 'add', range: [5, 8] })
})
test('split: the first press drops a mark at the playhead, the second marks the part between', () => {
  assert.deepEqual(T.splitAt(null, 4.12345), { mark: 4.123, range: null })
  assert.deepEqual(T.splitAt(4.123, 9.5), { mark: null, range: [4.123, 9.5] })
  assert.deepEqual(T.splitAt(9.5, 4.123), { mark: null, range: [4.123, 9.5] }) // the second split before the first
  assert.deepEqual(T.splitAt(4.123, 4.13), { mark: 4.123, range: null }) // same spot: nothing happens
})
