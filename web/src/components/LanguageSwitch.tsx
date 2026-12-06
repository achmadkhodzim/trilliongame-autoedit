import { LANG_NAME, LANGS, type Lang } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** English / Bahasa Indonesia, each named in its own language. */
export function LanguageSwitch({ value, onChange, label, className }: { value: Lang; onChange: (l: Lang) => void; label: string; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex w-full max-w-sm items-center gap-1 rounded-lg border bg-muted/40 p-1', className)}>
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          role="radio"
          aria-checked={value === l}
          lang={l}
          onClick={() => value !== l && onChange(l)}
          className={cn(
            'min-w-0 flex-1 truncate rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground',
            value === l && 'bg-background font-medium text-foreground shadow-xs',
          )}
        >
          {LANG_NAME[l]}
        </button>
      ))}
    </div>
  )
}
