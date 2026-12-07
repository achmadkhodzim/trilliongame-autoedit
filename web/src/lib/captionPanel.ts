import type { SocialInfo, SocialPlatform, UploadVideo } from './api.ts'
import { CAPTION_LIMITS, captionLength } from './caption.ts'

export type CaptionSource = { kind: 'making' } | { kind: 'ai'; model: string } | { kind: 'template' } | { kind: 'none' }

/** What the chip above the box says: writing while queued/running, else where the stored caption came from. */
export function captionSource(info: SocialInfo, platform: SocialPlatform): CaptionSource {
  if (info.pending) return { kind: 'making' }
  const c = info.platforms[platform]
  if (!c) return { kind: 'none' }
  return c.source === 'ai' ? { kind: 'ai', model: info.model ?? '' } : { kind: 'template' }
}

/** "118 / 150": the counted length (TikTok body, Shopee whole caption) over the limit. */
export function counterText(text: string, platform: SocialPlatform): string {
  return `${captionLength(text, platform)} / ${CAPTION_LIMITS[platform]}`
}

export function isOverLimit(text: string, platform: SocialPlatform): boolean {
  return captionLength(text, platform) > CAPTION_LIMITS[platform]
}

/** The body of the copied-log call: whatever is in the box, edited or not. */
export function copyPayload(platform: SocialPlatform, text: string): { platform: SocialPlatform; text: string } {
  return { platform, text }
}

/** Keep polling the list while any caption is being written. */
export function anyPending(videos: UploadVideo[] | undefined): boolean {
  return !!videos?.some((v) => v.social?.pending)
}
