import { useSyncExternalStore } from 'react'

/** Light or dark, per device: "device" follows the phone or PC setting. Stored in localStorage. */
export type ThemePref = 'device' | 'light' | 'dark'
export type Theme = 'light' | 'dark'
export const THEME_PREFS: ThemePref[] = ['device', 'light', 'dark']
const KEY = 'theme'
/** The page colour per mode, for the browser bar (matches --background in index.css). */
const BAR: Record<Theme, string> = { light: '#efedf2', dark: '#121317' }

export function parsePref(v: string | null): ThemePref {
  return v === 'light' || v === 'dark' ? v : 'device'
}

export function resolveTheme(pref: ThemePref, deviceDark: boolean): Theme {
  return pref === 'device' ? (deviceDark ? 'dark' : 'light') : pref
}

const media = () => window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()
let pref: ThemePref = typeof localStorage === 'undefined' ? 'device' : parsePref(localStorage.getItem(KEY))

function apply() {
  const theme = resolveTheme(pref, media().matches)
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[theme])
  listeners.forEach((l) => l())
}

export function setThemePref(p: ThemePref) {
  pref = p
  if (p === 'device') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, p)
  apply()
}

/** Call once at start-up: applies the mode and follows the device setting while "device" is picked. */
export function startTheme() {
  apply()
  media().addEventListener('change', apply)
}

const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l))

export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, () => pref)
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, () => resolveTheme(pref, media().matches))
}

/** The other mode, for the top-bar button (it picks a fixed mode; "Like this device" is on Your account). */
export function flipped(theme: Theme): Theme {
  return theme === 'dark' ? 'light' : 'dark'
}
