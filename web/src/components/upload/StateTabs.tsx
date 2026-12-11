import { ScrollRow } from '@/components/ScrollRow'
import { useT } from '@/lib/i18n'
import { STATE_TABS, type StateTab } from '@/lib/uploadState'
import { cn } from '@/lib/utils'

/** The upload status as pills, each with how many videos it holds. */
export function StateTabs({ value, counts, onChange }: { value: StateTab; counts: Record<StateTab, number>; onChange: (t: StateTab) => void }) {
  const t = useT()
  return (
    <ScrollRow active={value} className="min-w-0 sm:flex-1" innerClassName="gap-2">
      <div role="tablist" aria-label={t.upload.uploadStatus} className="flex gap-2">
        {STATE_TABS.map((k) => {
          const on = value === k
          return (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={on}
              data-active={on}
              onClick={() => onChange(k)}
              className={cn(
                'flex h-11 shrink-0 items-center gap-2 rounded-full border px-3 text-sm md:h-10',
                on ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {k === 'all' ? t.common.all : t.upload.state[k]}
              <span className={cn('rounded-full px-1.5 text-xs tabular-nums', on ? 'bg-primary-foreground/20' : 'bg-muted')}>{counts[k]}</span>
            </button>
          )
        })}
      </div>
    </ScrollRow>
  )
}
