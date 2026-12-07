import { Check, ChevronDown, Package, Search, X } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Input } from '@/components/ui/input'
import { useT } from '@/lib/i18n'
import { pickProducts, type ProductChoice } from '@/lib/listSearch'
import { cn } from '@/lib/utils'

/** Upload's product filter: a button that opens a search box over the products in the list
 *  (type to narrow, arrows + Enter to pick). A picked product shows with an X to clear it. */
export function ProductPicker({
  products,
  value,
  onChange,
  className,
}: {
  products: ProductChoice[]
  value: string // a product id, or 'all'
  onChange: (id: string) => void
  className?: string
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)
  const picked = value === 'all' ? null : (products.find((p) => p.id === value) ?? { id: value, name: value, n: 0 })
  const { rows, more } = pickProducts(products, q)
  // Row 0 is "All products" while nothing is typed
  const options: (ProductChoice | null)[] = q.trim() ? rows : [null, ...rows]

  const type = (text: string) => {
    setQ(text)
    setAt(0)
  }
  const toggle = (on: boolean) => {
    setOpen(on)
    setAt(0)
  }
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [at])

  const choose = (p: ProductChoice | null) => {
    onChange(p ? p.id : 'all')
    toggle(false)
    type('')
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setAt((i) => Math.min(i + 1, options.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setAt((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && options.length) {
      e.preventDefault()
      choose(options[at] ?? null)
    }
  }

  return (
    <Popover.Root open={open} onOpenChange={toggle}>
      <div className={cn('relative flex min-w-0', className)}>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={t.upload.product}
            className={cn(
              'flex h-11 w-full min-w-0 items-center gap-2 rounded-[0.25rem] border border-input px-3 text-left text-sm outline-none hover:border-foreground focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary md:h-10',
              picked && 'border-primary bg-primary/10 pr-11 md:pr-10',
            )}
          >
            <Package className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{picked ? picked.name : t.upload.allProducts}</span>
            {picked ? null : <ChevronDown className="size-4 shrink-0 text-muted-foreground" />}
          </button>
        </Popover.Trigger>
        {picked && (
          <button
            type="button"
            aria-label={t.upload.clearProduct}
            onClick={() => onChange('all')}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-[0.25rem] text-muted-foreground hover:text-foreground md:w-10"
          >
            <X className="size-4" />
          </button>
        )}
      </div>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-50 grid w-[min(22rem,calc(100vw-1.5rem))] gap-1.5 rounded-lg border bg-popover p-2 text-popover-foreground shadow-m2"
        >
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={q}
              onChange={(e) => type(e.target.value)}
              onKeyDown={onKey}
              placeholder={t.upload.searchProducts(products.length)}
              aria-label={t.upload.searchProductsAria}
              className="h-11 pl-8 md:h-10"
            />
          </div>
          {options.length ? (
            <ul ref={listRef} role="listbox" className="grid max-h-80 grid-cols-[minmax(0,1fr)] overflow-x-hidden overflow-y-auto">
              {options.map((p, i) => {
                const on = (p?.id ?? 'all') === value
                return (
                  <li key={p?.id ?? 'all'} role="option" aria-selected={on} data-i={i}>
                    <button
                      type="button"
                      onClick={() => choose(p)}
                      onMouseMove={() => setAt(i)}
                      className={cn(
                        'flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm md:min-h-9',
                        i === at && 'bg-accent',
                      )}
                    >
                      <span title={p?.name} className={cn('line-clamp-2 min-w-0 flex-1 leading-snug', !p && 'text-muted-foreground')}>
                        {p ? p.name : t.upload.allProducts}
                      </span>
                      {p && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{p.n}</span>}
                      <Check className={cn('size-4 shrink-0 text-primary', !on && 'invisible')} />
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="px-2 py-3 text-sm text-muted-foreground">{t.upload.noProductMatch(q.trim())}</p>
          )}
          {more > 0 && <p className="px-2 text-[11px] text-muted-foreground">{t.upload.moreProducts(more)}</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
