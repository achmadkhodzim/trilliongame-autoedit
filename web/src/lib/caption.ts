import type { SocialPlatform } from './api.ts'

export const CAPTION_PLATFORMS: SocialPlatform[] = ['tiktok', 'shopee']
export const CAPTION_LIMITS: Record<SocialPlatform, number> = { tiktok: 150, shopee: 200 }
export const CTA = 'Cek keranjang kiri bawah ya!'
export const PLATFORM_NAME: Record<SocialPlatform, string> = { tiktok: 'TikTok', shopee: 'Shopee' }

/** The lines before the CTA line, or before the first hashtag line when there is no CTA. */
export function bodyOf(text: string): string {
  const lines = text.split('\n')
  let end = lines.findIndex((l) => l.trim() === CTA)
  if (end < 0) end = lines.findIndex((l) => l.startsWith('#'))
  return (end < 0 ? lines : lines.slice(0, end)).join('\n')
}

/** Body length in code points (an emoji counts once). */
export function bodyLength(text: string): number {
  return [...bodyOf(text)].length
}

/** Copy to the clipboard; falls back to a hidden textarea on plain http. Never throws. */
export async function copyText(
  text: string,
  deps: { clipboard?: Pick<Clipboard, 'writeText'>; doc?: Document } = {},
): Promise<boolean> {
  const clipboard = 'clipboard' in deps ? deps.clipboard : globalThis.navigator?.clipboard
  if (clipboard) {
    try {
      await clipboard.writeText(text)
      return true
    } catch {
      // fall through to the textarea path
    }
  }
  const doc = deps.doc ?? globalThis.document
  if (!doc) return false
  const ta = doc.createElement('textarea')
  try {
    ta.value = text
    ta.readOnly = true
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    doc.body.appendChild(ta)
    ta.select()
    ta.setSelectionRange(0, text.length)
    return doc.execCommand('copy')
  } catch {
    return false
  } finally {
    ta.remove()
  }
}
