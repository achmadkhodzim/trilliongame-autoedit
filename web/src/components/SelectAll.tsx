import type { ReactNode } from 'react'

/** A checkbox that picks all of `names`, or none when they are all picked; dashed when some are. */
export function SelectAll({ names, picked, onChange, label, aria }: {
  names: string[]
  picked: ReadonlySet<string> | string[]
  onChange: (names: string[], on: boolean) => void
  label: ReactNode
  aria?: string
}) {
  const has = (x: string) => (Array.isArray(picked) ? picked.includes(x) : picked.has(x))
  const n = names.filter(has).length
  const all = n > 0 && n === names.length
  return (
    <label className="flex cursor-pointer items-center gap-2 hover:text-foreground">
      <input
        type="checkbox"
        className="size-4 accent-primary"
        checked={all}
        ref={(el) => {
          if (el) el.indeterminate = n > 0 && !all
        }}
        onChange={() => onChange(names, !all)}
        aria-label={aria}
      />
      {label}
    </label>
  )
}
