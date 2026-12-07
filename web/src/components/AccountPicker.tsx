import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { notePick, pickerOptions, useActiveAccount } from '@/lib/activeAccount'
import { useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'
import type { KeyboardEvent } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

/** Narrows every list to one of my accounts (or all of them). Saved on my record. */
export function AccountPicker({ className }: { className?: string }) {
  const t = useT().shell
  const me = useMe().data
  const [choice, setChoice] = useActiveAccount()
  if (!me) return null
  const options = pickerOptions(me)
  if (!options.length) {
    const hint = me.role === 'owner' ? t.noAccountsOwner : me.accounts.length ? t.accountsOff : t.noAccountsYet
    return <p className={cn('text-xs text-muted-foreground', className)}>{hint}</p>
  }
  const pick = { onPointerUp: notePick, onClick: notePick, onKeyDown: (e: KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && notePick() } // re-picking the shown value fires no change, but still ends a page's "No account"
  const known = choice === 'all' || options.some((a) => a.id === choice)
  return (
    <Select value={known ? choice : 'all'} onValueChange={(c) => setChoice(c).catch((e) => toast.error((e as Error).message))}>
      <SelectTrigger className={cn('h-11 w-full md:h-10', className)} aria-label={t.accountPicker}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all" {...pick}>{me.role === 'owner' ? t.allAccounts : t.allMyAccounts}</SelectItem>
        {options.map((a) => (
          <SelectItem key={a.id} value={a.id} {...pick}>
            {a.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
