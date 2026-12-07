import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { pickerOptions } from '@/lib/activeAccount'
import { useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'

/** Picks one of my active accounts; an upload needs it. */
export function AccountSelect({ value, onChange, disabled }: { value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const t = useT()
  const me = useMe().data
  const active = me ? pickerOptions(me) : []
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className="w-full" aria-label={t.accounts.pick.label}>
        <SelectValue placeholder={active.length ? t.accounts.pick.placeholder : t.accounts.pick.none} />
      </SelectTrigger>
      <SelectContent>
        {active.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {a.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
