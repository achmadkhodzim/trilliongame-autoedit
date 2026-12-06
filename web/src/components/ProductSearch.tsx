import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Check, Loader2, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Thumb } from '@/components/common'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export interface ProductHit {
  id: string
  name: string
  cover_title?: string | null
  title?: string
  has_photo: boolean
}

const MIN_CHARS = 2
const WAIT_MS = 250

/** Find a library product by typing. Nothing is loaded until 2 characters are typed (then
 * up to 20 matches from the server); before that the products of the latest edits show. */
export function ProductSearch({
  onPick,
  selected = [],
  exclude = [],
  disabled = false,
  placeholder,
  autoFocus = false,
}: {
  onPick: (p: ProductHit) => void
  selected?: string[]
  exclude?: string[]
  disabled?: boolean
  placeholder?: string
  autoFocus?: boolean
}) {
  const t = useT()
  const [q, setQ] = useState('')
  const [dq, setDq] = useState('')
  useEffect(() => {
    const id = setTimeout(() => setDq(q.trim()), WAIT_MS)
    return () => clearTimeout(id)
  }, [q])
  const typing = dq.replace(/\s/g, '').length >= MIN_CHARS
  const found = useQuery({
    queryKey: ['product-search', dq],
    queryFn: () => api.get<ProductHit[]>(`/api/products/search?q=${encodeURIComponent(dq)}&limit=20`),
    enabled: typing,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })
  const recent = useQuery({
    queryKey: ['product-recent'],
    queryFn: () => api.get<ProductHit[]>('/api/products/recent?limit=5'),
    enabled: !typing,
    staleTime: 30_000,
  })
  const rows = (typing ? found.data : recent.data)?.filter((p) => !exclude.includes(p.id)) || []
  const waiting = q.trim() !== dq || (typing && found.isFetching)

  return (
    <div className="grid gap-1.5">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder ?? t.products.search.placeholder}
          disabled={disabled}
          autoFocus={autoFocus}
          className="pl-8"
          aria-label={t.products.search.aria}
        />
        {waiting && q.trim().length >= MIN_CHARS && (
          <Loader2 className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {typing
          ? found.data && !rows.length && !waiting
            ? t.products.search.nothing(dq)
            : null
          : q.trim()
            ? t.products.search.oneMore
            : rows.length
              ? t.products.search.recentHint
              : t.products.search.typeHint}
      </p>
      {rows.length > 0 && (
        <ul className="grid max-h-72 grid-cols-[minmax(0,1fr)] gap-1 overflow-x-hidden overflow-y-auto">
          {rows.map((p) => {
            const on = selected.includes(p.id)
            return (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onPick(p)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-md border px-2 py-1.5 text-left text-sm hover:bg-accent/50 disabled:opacity-50',
                    on && 'border-primary bg-primary/10',
                  )}
                >
                  <Thumb src={p.has_photo ? `/api/products/${p.id}/photo` : null} className="size-9 shrink-0 rounded" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{p.name || p.title || p.id}</span>
                    {p.cover_title && <span className="block truncate text-xs text-muted-foreground">{p.cover_title}</span>}
                  </span>
                  {on && <Check className="size-4 shrink-0 text-primary" />}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
