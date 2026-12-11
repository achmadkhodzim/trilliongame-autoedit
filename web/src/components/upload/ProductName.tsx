import { Link } from 'react-router-dom'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** The product's name as a link to its page; muted "No product" when the video has none. */
export function ProductName({ id, name, className }: { id: string | null; name: string | null; className?: string }) {
  const t = useT()
  if (!id) return <span className={cn('block truncate text-muted-foreground', className)}>{name || t.upload.noProduct}</span>
  return (
    <Link to={`/products/${id}`} title={name ?? undefined} className={cn('block truncate hover:text-primary hover:underline', className)}>
      {name || id}
    </Link>
  )
}
