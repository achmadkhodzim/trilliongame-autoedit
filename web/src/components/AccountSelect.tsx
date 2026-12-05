import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useAccounts } from '@/lib/accounts'

/** Picks one active account; an upload needs it. */
export function AccountSelect({ value, onChange, disabled }: { value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const { data = [] } = useAccounts()
  const active = data.filter((a) => a.active)
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className="w-full" aria-label="Account">
        <SelectValue placeholder={active.length ? 'Pick an account' : 'No active accounts'} />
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
