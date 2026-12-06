import type { InputVideo } from './api.ts'
import { msgs } from './i18n.ts'

export interface TakeGroup {
  account_id: string | null
  account_name: string
  takes: InputVideo[]
}

/** Takes grouped by account, accounts in id order (A0001 first), "No account" last. Input order is kept inside a group.
 *  `noAccount` names the group of takes without an account (components pass `t.takes.noAccount`). */
export function groupTakes(takes: InputVideo[], noAccount: string = msgs().takes.noAccount): TakeGroup[] {
  const by = new Map<string | null, TakeGroup>()
  for (const t of takes) {
    const id = t.account_id ?? null
    let g = by.get(id)
    if (!g) by.set(id, (g = { account_id: id, account_name: t.account_name ?? noAccount, takes: [] }))
    g.takes.push(t)
  }
  return [...by.values()].sort((a, b) =>
    a.account_id === b.account_id ? 0 : a.account_id === null ? 1 : b.account_id === null ? -1 : a.account_id < b.account_id ? -1 : 1,
  )
}
