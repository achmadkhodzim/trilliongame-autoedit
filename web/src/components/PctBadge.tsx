import { pctTier } from '@/lib/commission'
import { fmtNumber, useLang } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** Owner's commission bands, the same everywhere a commission % shows: red under 6%, yellow 6-12%, green above 12%. */
export const PCT_TIER = { bad: 'bg-bad/12 text-bad', warn: 'bg-warn/15 text-warn', ok: 'bg-ok/12 text-ok' } as const

/** A commission % as a small coloured badge. A range ("9,5–17%") is coloured by its top end, the best offer. */
export function PctBadge({ value, hi, className }: { value: number; hi?: number; className?: string }) {
  const lang = useLang()
  const f = (n: number) => fmtNumber(n, { maximumFractionDigits: 2 }, lang)
  const text = hi != null && hi !== value ? `${f(value)}–${f(hi)}%` : `${f(value)}%`
  return (
    <span className={cn('inline-block rounded-md px-1.5 py-px font-medium whitespace-nowrap tabular-nums', PCT_TIER[pctTier(hi ?? value)], className)}>{text}</span>
  )
}
