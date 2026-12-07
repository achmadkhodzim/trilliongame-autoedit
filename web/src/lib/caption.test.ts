import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bodyLength, bodyOf, copyText, CTA } from './caption.ts'

test('bodyOf stops at the CTA', () => {
  assert.equal(
    bodyOf('Wangi awet\nDipakai pagi\nCek keranjang kiri bawah ya!\n#parfum'),
    'Wangi awet\nDipakai pagi',
  )
  assert.equal(bodyOf('Halo\n#a #b'), 'Halo')
})

test('bodyLength counts emoji as one', () => {
  assert.equal(bodyLength('ab😀\n' + CTA), 3)
})

function fakeDoc(copied: boolean | 'throw') {
  const calls = { exec: [] as string[], appended: 0, removed: 0, range: null as number[] | null }
  const ta: Record<string, unknown> = {
    style: {},
    select() {},
    setSelectionRange(a: number, b: number) {
      calls.range = [a, b]
    },
    remove() {
      calls.removed++
    },
  }
  const doc = {
    createElement: () => ta,
    body: { appendChild: () => void calls.appended++ },
    execCommand: (c: string) => {
      calls.exec.push(c)
      if (copied === 'throw') throw new Error('no')
      return copied
    },
  } as unknown as Document
  return { doc, calls, ta }
}

test('copyText uses the clipboard when there is one', async () => {
  const written: string[] = []
  const ok = await copyText('hi', { clipboard: { writeText: async (t) => void written.push(t) } })
  assert.equal(ok, true)
  assert.deepEqual(written, ['hi'])
})

test('copyText falls back without a clipboard (plain http)', async () => {
  const { doc, calls, ta } = fakeDoc(true)
  const ok = await copyText('héllo', { clipboard: undefined, doc })
  assert.equal(ok, true)
  assert.deepEqual(calls.exec, ['copy'])
  assert.equal(ta.readOnly, true)
  assert.deepEqual(calls.range, [0, 5])
  assert.equal(calls.removed, 1)
})

test('copyText returns false when both paths fail', async () => {
  const { doc, calls } = fakeDoc('throw')
  const ok = await copyText('x', {
    clipboard: { writeText: async () => Promise.reject(new Error('denied')) },
    doc,
  })
  assert.equal(ok, false)
  assert.equal(calls.removed, 1)
})

test('copyText puts the fallback textarea inside an open dialog', async () => {
  const { doc, calls } = fakeDoc(true)
  let inDialog = 0
  const dialog = { appendChild: () => void inDialog++ } as unknown as HTMLElement
  assert.equal(await copyText('x', { clipboard: undefined, doc, within: dialog }), true)
  assert.equal(inDialog, 1)
  assert.equal(calls.appended, 0)
})
