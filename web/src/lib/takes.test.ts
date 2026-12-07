import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { InputVideo } from './api.ts'
import { groupTakes } from './takes.ts'

const t = (name: string, account_id: string | null, account_name: string | null): InputVideo => ({
  name, account_id, account_name, size_mb: 1, modified: 0, arrived: 0, skipped: false, jobs: 0,
})

test('groups come in account order, No account last', () => {
  const g = groupTakes([t('x.mp4', null, null), t('b/1.mp4', 'A0002', 'Akun 2'), t('a/1.mp4', 'A0001', 'Akun 1'), t('b/2.mp4', 'A0002', 'Akun 2')])
  assert.deepEqual(g.map((x) => [x.account_id, x.account_name]), [['A0001', 'Akun 1'], ['A0002', 'Akun 2'], [null, 'No account']])
})
test('takes keep their input order inside a group', () => {
  const g = groupTakes([t('b/2.mp4', 'A0002', 'Akun 2'), t('b/1.mp4', 'A0002', 'Akun 2')])
  assert.deepEqual(g[0].takes.map((x) => x.name), ['b/2.mp4', 'b/1.mp4'])
})
test('no takes, no groups', () => {
  assert.deepEqual(groupTakes([]), [])
})
