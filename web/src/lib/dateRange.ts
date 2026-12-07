/** The date range shared by the Dashboard and the list pages: whole local days, `from` included, `to` (the next midnight) not. */
import { fmtDate, getLang, msgs, type Lang } from './i18n.ts'

export type Preset = 'all' | 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'custom'
export interface RangeChoice {
  preset: Preset
  start?: string // YYYY-MM-DD, custom only
  end?: string
}
export interface Range {
  from: number // epoch seconds
  to: number
}

export const PRESETS: Preset[] = ['today', 'yesterday', '7d', '30d', 'month', 'custom']
/** For list pages: the same menu with "All time" first. */
export const LIST_PRESETS: Preset[] = ['all', ...PRESETS]

export function presetLabel(p: Preset, lang: Lang = getLang()): string {
  return msgs(lang).shell.range.presets[p]
}

const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }

const MAX_DAYS = 366

const sec = (d: Date) => d.getTime() / 1000
const midnight = (y: number, m: number, d: number) => new Date(y, m, d)

function parseDay(s?: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '')
  if (!m) return null
  const d = midnight(+m[1], +m[2] - 1, +m[3])
  return isNaN(d.getTime()) ? null : d
}

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function rangeFor(c: RangeChoice, now: number): Range {
  const n = new Date(now * 1000)
  const [y, m, d] = [n.getFullYear(), n.getMonth(), n.getDate()]
  const tomorrow = sec(midnight(y, m, d + 1))
  switch (c.preset) {
    case 'today': return { from: sec(midnight(y, m, d)), to: tomorrow }
    case 'yesterday': return { from: sec(midnight(y, m, d - 1)), to: sec(midnight(y, m, d)) }
    case '30d': return { from: sec(midnight(y, m, d - 29)), to: tomorrow }
    case 'month': return { from: sec(midnight(y, m, 1)), to: tomorrow }
    case 'custom': {
      let a = parseDay(c.start)
      let b = parseDay(c.end)
      if (!a || !b) break
      if (a > b) [a, b] = [b, a]
      const end = midnight(b.getFullYear(), b.getMonth(), b.getDate() + 1)
      const first = midnight(b.getFullYear(), b.getMonth(), b.getDate() - (MAX_DAYS - 1))
      return { from: sec(a < first ? first : a), to: sec(end) }
    }
  }
  return { from: sec(midnight(y, m, d - 6)), to: tomorrow }
}

/** The range to filter a list by; null means no date limit (All time). */
export function listRange(c: RangeChoice, now: number): Range | null {
  return c.preset === 'all' ? null : rangeFor(c, now)
}

export function inRange(t: number | null | undefined, r: Range): boolean {
  return t != null && t >= r.from && t < r.to
}

/** Every local day of the range, oldest first. */
export function daysIn(r: Range, lang: Lang = getLang()): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = []
  const s = new Date(r.from * 1000)
  for (let i = 0; ; i++) {
    const d = midnight(s.getFullYear(), s.getMonth(), s.getDate() + i)
    if (sec(d) >= r.to || i > MAX_DAYS) break
    out.push({ key: dayKey(d), label: fmtDate(d, DAY, lang) })
  }
  return out
}

export function rangeLabel(c: RangeChoice, now: number, lang: Lang = getLang()): string {
  if (c.preset !== 'custom') return presetLabel(c.preset, lang)
  const r = rangeFor(c, now)
  const fmt = (t: number) => fmtDate(t, DAY, lang)
  const last = r.to - 86400 / 2 // some time on the last day
  return fmt(r.from) === fmt(last) ? fmt(r.from) : `${fmt(r.from)} – ${fmt(last)}`
}
