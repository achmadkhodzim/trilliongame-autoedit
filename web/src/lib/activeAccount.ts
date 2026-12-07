import { useQueryClient } from '@tanstack/react-query'
import { useMe } from './me.ts'
import { api, type AccountBrief, type Me } from './api.ts'

/** What the pages are narrowed to: every account of the user, none, or one account id. */
export type AccountChoice = 'all' | 'none' | string

/** The `account=` query value for a choice; null: send nothing (all of the user's accounts). */
export function accountParam(choice: AccountChoice): string | null {
  return choice === 'all' ? null : choice
}

/** Accounts the picker offers: the active ones, by name. */
export function pickerOptions(me: { accounts: AccountBrief[] }): AccountBrief[] {
  return me.accounts.filter((a) => a.active).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

const LISTS = [['jobs'], ['upload'], ['products'], ['inputs']]

/** The user's active account and a setter that saves it on their record. */
export function useActiveAccount(): [AccountChoice, (c: Exclude<AccountChoice, 'none'>) => Promise<void>] {
  const qc = useQueryClient()
  const choice: AccountChoice = useMe().data?.active_account ?? 'all'
  const set = async (c: Exclude<AccountChoice, 'none'>) => {
    const me = await api.put<Me>('/api/me/active-account', { account_id: c === 'all' ? null : c })
    qc.setQueryData(['me'], me)
    await Promise.all(LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })))
  }
  return [choice, set]
}
