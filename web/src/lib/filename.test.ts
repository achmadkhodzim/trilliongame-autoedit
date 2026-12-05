import assert from 'node:assert/strict'
import { test } from 'node:test'
import { foldFileName } from './filename.ts'

test('file names fold like the server: accents dropped, a-z0-9 only, 40 max', () => {
  assert.equal(foldFileName('Rider Vest - Singlet Pria'), 'ridervestsingletpria')
  assert.equal(foldFileName('L’Oréal Paris'), 'lorealparis')
  assert.equal(foldFileName('--- '), '')
  assert.equal(foldFileName('a'.repeat(60)).length, 40)
})
