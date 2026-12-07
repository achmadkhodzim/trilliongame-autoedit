import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useMe } from './me.ts'
import { api, type AccountBrief, type Me, type Product, type UploadList } from './api.ts'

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

/** The account a new upload goes to: the active account, else the only active one, else '' (must pick). */
export function defaultUploadAccount(me: Pick<Me, 'accounts' | 'active_account'>): string {
  const options = pickerOptions(me)
  if (me.active_account && options.some((a) => a.id === me.active_account)) return me.active_account
  return options.length === 1 ? options[0].id : ''
}

/** The products list for an account (null: all of the user's); plain key and URL when unscoped. */
export function productsQuery(account: string | null): { key: unknown[]; url: string } {
  return account
    ? { key: ['products', { account }], url: `/api/products?account=${encodeURIComponent(account)}` }
    : { key: ['products'], url: '/api/products' }
}

/** The upload list for an account choice and state (the key is shared by every page that reads it). */
export function uploadQuery(choice: AccountChoice, state: string): { key: unknown[]; url: string } {
  const q = new URLSearchParams()
  const account = accountParam(choice)
  if (account) q.set('account', account)
  if (state !== 'all') q.set('state', state)
  return { key: ['upload', choice, state], url: `/api/upload${q.size ? `?${q}` : ''}` }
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

/**
 * The account choice of a list page: the shared active account, or 'none' (no-account videos),
 * which only this page holds and which ends when the active account changes.
 */
export function usePageAccount(): [AccountChoice, (c: AccountChoice) => Promise<void>] {
  const [active, setActive] = useActiveAccount()
  const [none, setNone] = useState<string | null>(null) // the active account 'none' was chosen under
  const choice: AccountChoice = none === active ? 'none' : active
  const set = async (c: AccountChoice) => {
    if (c === 'none') return setNone(active)
    setNone(null)
    if (c !== active) await setActive(c)
  }
  return [choice, set]
}

/** Products, with the numbers of the active account. */
export function useProducts() {
  const [active] = useActiveAccount()
  const { key, url } = productsQuery(accountParam(active))
  return useQuery({ queryKey: key, queryFn: () => api.get<Product[]>(url) })
}

/** The upload list of the active account (all states). */
export function useUploadList(choice: AccountChoice, state = 'all', refetchInterval?: (data: UploadList | undefined) => number | false) {
  const { key, url } = uploadQuery(choice, state)
  return useQuery({ queryKey: key, queryFn: () => api.get<UploadList>(url), refetchInterval: refetchInterval ? (q) => refetchInterval(q.state.data) : undefined })
}
