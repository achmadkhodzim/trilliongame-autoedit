/** Upload states of a video and how a report changes them. */
export type UploadState = 'ready' | 'shopee' | 'tiktok' | 'both'
type Platform = 'shopee' | 'tiktok'

/** The state once a report on `platform` is saved. */
export function afterReport(state: UploadState, platform: Platform): UploadState {
  if (state === 'ready') return platform
  return state === platform ? state : 'both'
}

/** A count tab: one upload state, or all videos. */
export type StateTab = UploadState | 'all'

export const STATE_TABS: StateTab[] = ['ready', 'shopee', 'tiktok', 'both', 'all']

/** How many rows are in each state, plus the total under `all`. */
export function countStates(rows: { state: UploadState }[]): Record<StateTab, number> {
  const counts: Record<StateTab, number> = { ready: 0, shopee: 0, tiktok: 0, both: 0, all: 0 }
  for (const row of rows) {
    counts[row.state] += 1
    counts.all += 1
  }
  return counts
}

/** The rows shown under a tab, in their original order. */
export function inTab<T extends { state: UploadState }>(rows: T[], tab: StateTab): T[] {
  return tab === 'all' ? rows.slice() : rows.filter((row) => row.state === tab)
}

/** True when `x` is one of the count tab names. */
export function isStateTab(x: unknown): x is StateTab {
  return typeof x === 'string' && (STATE_TABS as string[]).includes(x)
}
