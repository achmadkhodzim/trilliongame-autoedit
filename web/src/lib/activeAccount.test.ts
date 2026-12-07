import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountParam, pickerOptions } from './activeAccount.ts'

test('accountParam: all sends nothing, none and ids go as they are', () => {
  assert.equal(accountParam('all'), null)
  assert.equal(accountParam('none'), 'none')
  assert.equal(accountParam('A1'), 'A1')
})

test('pickerOptions drops inactive accounts and sorts by name', () => {
  const accounts = [
    { id: 'A1', name: 'Zeta', folder: 'z', active: true },
    { id: 'A2', name: 'Old', folder: 'o', active: false },
    { id: 'A3', name: 'alpha', folder: 'a', active: true },
  ]
  assert.deepEqual(pickerOptions({ accounts }).map((a) => a.id), ['A3', 'A1'])
})
