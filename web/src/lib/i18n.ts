// UI language: English or Bahasa Indonesia, picked per person.
// The pick lives on the user record (PUT /api/me/language) and in localStorage, which is what
// the login page and the first paint use before /api/me answers.
// Strings live in src/i18n/<namespace>.ts: `en` is the shape, `id` must match it (tsc checks).
import { useSyncExternalStore } from 'react'
import { messages, type Messages } from '../i18n/index.ts'

export type Lang = 'en' | 'id'
export type { Messages }
export const LANGS: Lang[] = ['en', 'id']
/** Each language by its own name, so people find theirs whatever the UI shows now. */
export const LANG_NAME: Record<Lang, string> = { en: 'English', id: 'Bahasa Indonesia' }

const KEY = 'ui.lang'

export function isLang(v: unknown): v is Lang {
  return v === 'en' || v === 'id'
}

/** The language to start in: a saved pick, else the browser's (Indonesian if it lists id first
 *  among en/id), else English. */
export function detectLang(saved: string | null | undefined, browser: readonly string[] = []): Lang {
  if (isLang(saved)) return saved
  for (const b of browser) {
    const base = b.toLowerCase().split('-')[0]
    if (base === 'id' || base === 'in') return 'id'
    if (base === 'en') return 'en'
  }
  return 'en'
}

/** The Intl locale for a language. */
export function locale(lang: Lang): string {
  return lang === 'id' ? 'id-ID' : 'en'
}

function readSaved(): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY)
  } catch {
    return null
  }
}

/** True when this browser holds an explicit pick (made on the login page or Your account). */
export function hasSavedLang(): boolean {
  return isLang(readSaved())
}

let current: Lang = detectLang(readSaved(), typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language])
const listeners = new Set<() => void>()
if (typeof document !== 'undefined') document.documentElement.lang = current

export function getLang(): Lang {
  return current
}

/** Switch the UI language here and remember it in this browser (the server copy is separate). */
export function setLang(lang: Lang): void {
  try {
    localStorage.setItem(KEY, lang)
  } catch {
    // private mode: the pick lasts for this page only
  }
  if (lang === current) return
  current = lang
  if (typeof document !== 'undefined') document.documentElement.lang = lang
  listeners.forEach((l) => l())
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The current language; re-renders the component when it changes. */
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, getLang)
}

/** The strings of the current language; re-renders the component when it changes. */
export function useT(): Messages {
  return messages[useLang()]
}

/** The strings of a language (outside components: toasts, helpers). Defaults to the current one. */
export function msgs(lang: Lang = current): Messages {
  return messages[lang]
}

// ---------- dates and numbers ----------

type When = number | Date // epoch seconds or a Date

const toDate = (t: When) => (t instanceof Date ? t : new Date(t * 1000))

export function fmtDate(t: When, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }, lang: Lang = current): string {
  return toDate(t).toLocaleDateString(locale(lang), opts)
}

export function fmtDateTime(t: When, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }, lang: Lang = current): string {
  return toDate(t).toLocaleString(locale(lang), opts)
}

export function fmtTime(t: When, lang: Lang = current): string {
  return toDate(t).toLocaleTimeString(locale(lang), { hour: '2-digit', minute: '2-digit', hour12: false })
}

export function fmtNumber(n: number, opts?: Intl.NumberFormatOptions, lang: Lang = current): string {
  return n.toLocaleString(locale(lang), opts)
}

/** "just now", "5m ago", "3h ago", then the date. */
export function timeAgo(ts: number, lang: Lang = current, now: number = Date.now() / 1000): string {
  const s = Math.max(0, now - ts)
  const c = messages[lang].common
  if (s < 60) return c.justNow
  if (s < 3600) return c.minutesAgo(Math.floor(s / 60))
  if (s < 86400) return c.hoursAgo(Math.floor(s / 3600))
  return fmtDate(ts, { day: 'numeric', month: 'short', year: 'numeric' }, lang)
}

/** A pipeline step's name ("Transcribing"), or `fallback` for an unknown or empty step. */
export function stepLabel(step: string | null | undefined, fallback = '', lang: Lang = current): string {
  const steps: Record<string, string> = messages[lang].steps
  return (step && steps[step]) || fallback
}
