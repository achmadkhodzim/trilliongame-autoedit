/** A seller-link limit typed in a box: empty = no limit (null), else a whole number of 1 or more. */
export function parseLimit(text: string): number | null | 'invalid' {
  const t = text.trim()
  if (t === '') return null
  if (!/^\d+$/.test(t) || Number(t) < 1) return 'invalid'
  return Number(t)
}
