import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountParam, defaultUploadAccount, pickerOptions, inputsQuery, noneHeld, noneHeldAt, productsQuery, uploadQuery } from './activeAccount.ts'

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

const acc = (id: string, active = true) => ({ id, name: id, folder: id, active })
test('defaultUploadAccount', () => {
  assert.equal(defaultUploadAccount({ accounts: [acc('A1'), acc('A2')], active_account: 'A2' }), 'A2')
  assert.equal(defaultUploadAccount({ accounts: [acc('A1')], active_account: null }), 'A1')
  assert.equal(defaultUploadAccount({ accounts: [acc('A1'), acc('A2')], active_account: null }), '')
  assert.equal(defaultUploadAccount({ accounts: [acc('A1'), acc('A2', false)], active_account: 'A2' }), 'A1')
  assert.equal(defaultUploadAccount({ accounts: [acc('A1', false)], active_account: null }), '')
})

test('productsQuery and uploadQuery', () => {
  assert.deepEqual(productsQuery(null), { key: ['products'], url: '/api/products' })
  assert.equal(productsQuery('A1').url, '/api/products?account=A1')
  assert.ok(JSON.stringify(productsQuery('A1').key).includes('A1'))
  assert.deepEqual(uploadQuery('all', 'all'), { key: ['upload', 'all', 'all'], url: '/api/upload' })
  assert.equal(uploadQuery('none', 'ready').url, '/api/upload?account=none&state=ready')
  assert.equal(uploadQuery('A1', 'all').url, '/api/upload?account=A1')
})

test('noneHeld: No account ends when the active account changes, and stays ended', () => {
  let held: string | null = 'all' // No account picked while active is all
  const step = (active: string) => (held = noneHeld(held, active))
  assert.equal(step('all'), 'all')
  assert.equal(step('A1'), null) // sidebar moved to A1
  assert.equal(step('all'), null) // and back: No account does not come back
})

test('noneHeldAt: any use of the picker ends No account, even the same value', () => {
  const chosen = { under: 'all', picks: 3 }
  assert.deepEqual(noneHeldAt(chosen, 'all', 3), chosen)
  assert.equal(noneHeldAt(chosen, 'all', 4), null) // sidebar re-picked "all": no change of value, still ends it
  assert.equal(noneHeldAt(chosen, 'A1', 3), null)
  assert.equal(noneHeldAt(null, 'all', 3), null)
})

test('inputsQuery', () => {
  assert.deepEqual(inputsQuery('all'), { key: ['inputs', 'all'], url: '/api/inputs' })
  assert.equal(inputsQuery('A1').url, '/api/inputs?account=A1')
})
