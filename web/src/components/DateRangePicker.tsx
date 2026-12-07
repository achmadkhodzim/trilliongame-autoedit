import { CalendarDays } from 'lucide-react'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { dayKey, presetLabel, PRESETS, type Preset, type RangeChoice } from '@/lib/dateRange'
import { useLang, useT } from '@/lib/i18n'

/** The range, kept in this browser under `key`. */
export function useRangeChoice(
  key: string,
  opts: { fallback?: RangeChoice; presets?: Preset[] } = {},
): [RangeChoice, (c: RangeChoice) => void] {
  const { fallback = { preset: '7d' }, presets = PRESETS } = opts
  const [choice, setChoice] = useState<RangeChoice>(() => {
    try {
      const c = JSON.parse(localStorage.getItem(key) ?? '') as RangeChoice
      if (presets.includes(c.preset)) return c
    } catch { /* none saved */ }
    return fallback
  })
  const set = (c: RangeChoice) => {
    setChoice(c)
    localStorage.setItem(key, JSON.stringify(c))
  }
  return [choice, set]
}

/** A preset menu; "Custom" adds a from and a to date (both days included). */
export function DateRangePicker({ value, onChange, presets = PRESETS }: { value: RangeChoice; onChange: (c: RangeChoice) => void; presets?: Preset[] }) {
  const t = useT().shell.range
  const lang = useLang()
  const today = dayKey(new Date())
  const pick = (p: Preset) => {
    if (p !== 'custom') return onChange({ preset: p })
    const weekAgo = new Date()
    weekAgo.setDate(weekAgo.getDate() - 6)
    onChange({ preset: 'custom', start: value.start ?? dayKey(weekAgo), end: value.end ?? today })
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={value.preset} onValueChange={(p) => pick(p as Preset)}>
        <SelectTrigger className="w-40" aria-label={t.aria}>
          <CalendarDays className="text-muted-foreground" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {presets.map((p) => (
            <SelectItem key={p} value={p}>
              {presetLabel(p, lang)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {value.preset === 'custom' && (
        <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Input type="date" aria-label={t.from} className="w-36" max={today} value={value.start ?? ''} onChange={(e) => onChange({ ...value, start: e.target.value })} />
          {t.toWord}
          <Input type="date" aria-label={t.to} className="w-36" max={today} value={value.end ?? ''} onChange={(e) => onChange({ ...value, end: e.target.value })} />
        </div>
      )}
    </div>
  )
}
