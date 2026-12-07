import { toast } from 'sonner'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { pickerOptions, type AccountChoice } from '@/lib/activeAccount'
import { useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'
import { cn } from '@/lib/utils'

/** The account dropdown of Jobs and Upload: all my accounts, each account, and "No account" when allowed. */
export function AccountFilter({
  value,
  onChange,
  label,
  className,
}: {
  value: AccountChoice
  onChange: (c: AccountChoice) => Promise<void>
  label: string
  className?: string
}) {
  const t = useT()
  const me = useMe().data
  if (!me) return null
  const options = pickerOptions(me)
  if (!options.length && !me.sees_no_account) return null
  const known = value === 'all' || (value === 'none' && me.sees_no_account) || options.some((a) => a.id === value)
  return (
    <Select value={known ? value : 'all'} onValueChange={(c) => onChange(c).catch((e) => toast.error((e as Error).message))}>
      <SelectTrigger className={cn('data-[size=default]:h-11 md:data-[size=default]:h-10', className)} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{me.role === 'owner' ? t.shell.allAccounts : t.shell.allMyAccounts}</SelectItem>
        {options.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {a.name}
          </SelectItem>
        ))}
        {me.sees_no_account && <SelectItem value="none">{t.jobs.noAccount}</SelectItem>}
      </SelectContent>
    </Select>
  )
}
