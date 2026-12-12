import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchGuesses } from './matchPicks.ts'

const products = [
  { id: 'P1', name: 'One' },
  { id: 'P2', name: 'Two' },
]

test('names which methods picked each guess', () => {
  const m = { guesses: ['P1', 'P2'], text: { product: 'P1' }, vision: { product: 'P2' }, claude: { product: 'P2' } }
  assert.deepEqual(matchGuesses(m, products), [
    { id: 'P1', name: 'One', by: ['text'] },
    { id: 'P2', name: 'Two', by: ['vision', 'claude'] },
  ])
})

test('drops unknown products', () => {
  assert.deepEqual(matchGuesses({ guesses: ['P1', 'PX'], text: { product: 'PX' } }, products).map((g) => g.id), ['P1'])
})

test('handles null and missing guesses', () => {
  assert.deepEqual(matchGuesses(null, products), [])
  assert.deepEqual(matchGuesses({}, products), [])
})
