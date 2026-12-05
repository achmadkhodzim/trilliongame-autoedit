/** Which account a video is filed under, for the Jobs filter and the owner's "Set account". */
type HasAccount = { account_id?: string | null }

/** 'all', 'none' (videos with no account), or one account's id. */
export function byAccount<T extends HasAccount>(jobs: T[], filter: string): T[] {
  if (filter === 'all') return jobs
  if (filter === 'none') return jobs.filter((j) => !j.account_id)
  return jobs.filter((j) => j.account_id === filter)
}

/** The videos "Set account" changes: only those with no account, unless `alsoMove` also takes
 *  those under another account. `moving` counts the ones taken away from another account. */
export function accountTargets<T extends HasAccount>(jobs: T[], account: string, alsoMove: boolean): { todo: T[]; moving: number } {
  if (!account) return { todo: [], moving: 0 }
  const todo = jobs.filter((j) => !j.account_id || (alsoMove && j.account_id !== account))
  return { todo, moving: todo.filter((j) => j.account_id).length }
}
