/** m:ss.s (dec digits after the point; 0 gives m:ss). */
export function fmtT(t: number, dec = 1): string {
  const f = 10 ** dec
  const n = Math.round(Math.max(0, t) * f) / f
  const m = Math.floor(n / 60)
  const s = (n - m * 60).toFixed(dec)
  return `${m}:${s.padStart(dec ? 3 + dec : 2, '0')}`
}

export const inKeep = (keep: [number, number][], t: number) => keep.some(([s, e]) => t >= s && t <= e)
