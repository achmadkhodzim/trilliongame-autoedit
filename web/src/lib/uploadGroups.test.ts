import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupByProduct, savedView } from './uploadGroups.ts'

const v = (id: string, product_id: string | null, product_name: string | null, state: 'ready' | 'shopee' | 'tiktok' | 'both') => ({ id, product_id, product_name, state })

test('groups by product name, keeping the row order inside a group', () => {
  const rows = [v('1', 'p2', 'Wardah tint', 'ready'), v('2', 'p1', 'Maskara BNB', 'ready'), v('3', 'p2', 'Wardah tint', 'ready')]
  const g = groupByProduct(rows, rows)
  assert.deepEqual(g.map((x) => x.name), ['Maskara BNB', 'Wardah tint'])
  assert.deepEqual(g[1].rows.map((r) => r.id), ['1', '3'])
})

test('videos without a product form one group, last', () => {
  const rows = [v('1', null, null, 'ready'), v('2', 'p1', 'Zeta', 'ready'), v('3', null, null, 'ready')]
  const g = groupByProduct(rows, rows)
  assert.deepEqual(g.map((x) => x.id), ['p1', null])
  assert.equal(g[1].rows.length, 2)
})

test('one product id under two names is one group', () => {
  const rows = [v('1', 'p1', 'Old name', 'ready'), v('2', 'p1', 'New name', 'ready')]
  assert.equal(groupByProduct(rows, rows).length, 1)
})

test('header counts come from the whole filtered list, not the tab', () => {
  const all = [v('1', 'p1', 'A', 'ready'), v('2', 'p1', 'A', 'shopee'), v('3', 'p1', 'A', 'both'), v('4', 'p1', 'A', 'tiktok')]
  const g = groupByProduct([all[0]], all)
  assert.deepEqual(g[0].counts, { notPosted: 1, shopee: 2, tiktok: 2 })
})

test('a product with nothing in the tab gets no group', () => {
  const all = [v('1', 'p1', 'A', 'ready'), v('2', 'p2', 'B', 'both')]
  assert.deepEqual(groupByProduct([all[0]], all).map((x) => x.id), ['p1'])
})

test('the view defaults to the list when nothing is saved', () => {
  assert.equal(savedView(), 'list')
})
