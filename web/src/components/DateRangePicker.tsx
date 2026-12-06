import { CalendarDays } from 'lucide-react'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { dayKey, PRESET_LABEL, type Preset, type RangeChoice } from '@/lib/dateRange'

const PRESETS = Object.keys(PRESET_LABEL) as Preset[]

/** The range, kept in this browser under `key`. */
export function useRangeChoice(key: string): [RangeChoice, (c: RangeChoice) => void] {
  const [choice, setChoice] = useState<RangeChoice>(() => {
    try {
      const c = JSON.parse(localStorage.getItem(key) ?? '') as RangeChoice
      if (PRESETS.includes(c.preset)) return c
    } catch { /* none saved */ }
    return { preset: '7d' }
  })
  const set = (c: RangeChoice) => {
    setChoice(c)
    localStorage.setItem(key, JSON.stringify(c))
  }
  return [choice, set]
}

/** A preset menu; "Custom" adds a from and a to date (both days included). */
export function DateRangePicker({ value, onChange }: { value: RangeChoice; onChange: (c: RangeChoice) => void }) {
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
        <SelectTrigger className="w-40" aria-label="Date range">
          <CalendarDays className="text-muted-foreground" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PRESETS.map((p) => (
            <SelectItem key={p} value={p}>
              {PRESET_LABEL[p]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {value.preset === 'custom' && (
        <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Input type="date" aria-label="From" className="w-36" max={today} value={value.start ?? ''} onChange={(e) => onChange({ ...value, start: e.target.value })} />
          to
          <Input type="date" aria-label="To" className="w-36" max={today} value={value.end ?? ''} onChange={(e) => onChange({ ...value, end: e.target.value })} />
        </div>
      )}
    </div>
  )
}
