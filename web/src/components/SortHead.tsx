import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import { useT } from '@/lib/i18n'
import type { SortDir } from '@/lib/productTable'
import { cn } from '@/lib/utils'

/** A table header that sorts its column: click to sort, again to flip. Numbers sit right. */
export function SortHead<K extends string>({ k, sort, onSort, label, tip, numeric, className }: {
  k: K
  sort: { key: K; dir: SortDir }
  onSort: (k: K) => void
  label: string
  tip?: string
  numeric?: boolean
  className?: string
}) {
  const t = useT()
  const on = sort.key === k
  const Icon = !on ? ChevronsUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th scope="col" aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={cn('px-2 py-0 font-medium', numeric ? 'text-right' : 'text-left', className)}>
      <button
        type="button"
        onClick={() => onSort(k)}
        title={tip ? `${tip}. ${t.products.sortCol(label)}` : t.products.sortCol(label)}
        className={cn('inline-flex h-10 items-center gap-1 rounded-md px-1 whitespace-nowrap hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring', on && 'text-foreground', numeric && 'flex-row-reverse')}
      >
        {label}
        <Icon className={cn('size-3.5 shrink-0', !on && 'opacity-40')} />
      </button>
    </th>
  )
}
