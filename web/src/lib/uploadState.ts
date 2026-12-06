/** Upload states of a video and how a report changes them. */
export type UploadState = 'ready' | 'shopee' | 'tiktok' | 'both'
type Platform = 'shopee' | 'tiktok'

/** The state once a report on `platform` is saved. */
export function afterReport(state: UploadState, platform: Platform): UploadState {
  if (state === 'ready') return platform
  return state === platform ? state : 'both'
}
