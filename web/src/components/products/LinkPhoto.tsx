import { ImageOff } from 'lucide-react'
import { useState } from 'react'
import type { Product, ProductLink } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { thumbUrl } from '@/lib/linkTable'
import { cn } from '@/lib/utils'
import { photoUrl } from './ProductParts'

/** The link's own photo, or the product photo (dashed) when it has none yet or Shopee's fails. */
export function LinkPhoto({ link, product, className }: { link: ProductLink; product: Product; className?: string }) {
  const t = useT()
  const [broken, setBroken] = useState(false)
  const own = link.image && !broken ? thumbUrl(link.image) : null
  const src = own ?? photoUrl(product)
  if (!src) {
    return (
      <span className={cn('flex items-center justify-center bg-muted text-muted-foreground', className)}>
        <ImageOff className="size-4" />
      </span>
    )
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => own && setBroken(true)}
      title={own ? undefined : t.products.noLinkPhoto}
      className={cn('bg-muted object-cover', !own && 'opacity-60 outline-1 outline-offset-[-1px] outline-dashed outline-border', className)}
    />
  )
}
