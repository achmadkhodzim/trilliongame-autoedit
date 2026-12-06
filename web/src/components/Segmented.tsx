import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

/** M3 segmented buttons: one outlined pill split into choices; the picked one is tinted and ticked. */
export function Segmented<T extends string>({ value, options, onChange, label, className }: {
  value: T
  options: { value: T; label: string; lang?: string }[]
  onChange: (v: T) => void
  label: string
  className?: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex w-full max-w-sm overflow-hidden rounded-full border border-input', className)}>
      {options.map((o, i) => {
        const on = value === o.value
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            lang={o.lang}
            onClick={() => !on && onChange(o.value)}
            className={cn(
              'flex h-10 min-w-0 flex-1 items-center justify-center gap-1 px-2 text-sm sm:gap-1.5 sm:px-3 font-medium transition-colors duration-200 ease-emphasized hover:bg-foreground/8 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
              i > 0 && 'border-l border-input',
              on && 'bg-secondary text-secondary-foreground hover:bg-secondary',
            )}
          >
            {on && <Check className="size-4 shrink-0 animate-in zoom-in-50 duration-200" />}
            <span className="truncate">{o.label}</span>
          </button>
        )
      })}
    </div>
  )
}
