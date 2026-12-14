import { useQuery } from '@tanstack/react-query'
import { Ban, ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api, PLATFORM_NAMES, type Platform, type PostReport, type Product, type ProductLink } from '@/lib/api'
import { fmtDate, useT } from '@/lib/i18n'
import { shortUrl } from '@/lib/productTable'

/** Where a finished video was posted and which seller links each post carries, in the order they
 *  went in. A link of another product (a borrowed one) names its product. */
export function JobPosts({ jobId, productId }: { jobId: string; productId: string | null }) {
  const t = useT()
  const j = t.jobDetail
  const posts = useQuery({ queryKey: ['job-posts', jobId], queryFn: () => api.get<Partial<Record<Platform, PostReport>>>(`/api/jobs/${jobId}/posts`) })
  const products = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/api/products') })
  const byId = new Map<string, { link: ProductLink; product: Product }>()
  for (const p of products.data ?? []) for (const l of p.links ?? []) byId.set(l.id, { link: l, product: p })
  const entries = Object.entries(posts.data ?? {}) as [Platform, PostReport][]
  if (!posts.data) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{j.postedWith}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {entries.length === 0 && <p className="text-sm text-muted-foreground">{j.notPostedYet}</p>}
        {entries.map(([platform, r]) => r.ok === false ? (
          <section key={platform} className="grid gap-1.5">
            <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-bad">
              <Ban className="size-4 shrink-0" />
              <span className="truncate">
                {t.upload.notOkTitle(PLATFORM_NAMES[platform])}
                <span className="font-normal text-muted-foreground"> · {r.reported_by_name} · {fmtDate(r.reported_at)}</span>
              </span>
            </p>
            <p className="rounded-lg border border-bad/40 bg-bad/5 px-2.5 py-2 text-sm whitespace-pre-line">{r.reason}</p>
          </section>
        ) : (
          <section key={platform} className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate text-sm font-medium">
                {j.postedOn(PLATFORM_NAMES[platform], r.account_name)}
                <span className="font-normal text-muted-foreground"> · {r.reported_by_name} · {fmtDate(r.reported_at)}</span>
              </p>
              <Button asChild variant="outline" className="min-h-11 shrink-0 md:min-h-9">
                <a href={r.video_url} target="_blank" rel="noreferrer">
                  <ExternalLink /> {t.upload.openVideo(PLATFORM_NAMES[platform])}
                </a>
              </Button>
            </div>
            {r.link_ids.length === 0 && <p className="text-xs text-muted-foreground">{j.noLinksInPost}</p>}
            {r.link_ids.length > 0 && (
              <ol className="grid gap-1">
                {r.link_ids.map((id, i) => {
                  const hit = byId.get(id)
                  if (!hit) {
                    return (
                      <li key={id} className="flex items-center gap-2 rounded-lg border border-dashed px-2.5 py-1.5 text-xs text-muted-foreground">
                        <span className="w-4 shrink-0 text-center tabular-nums">{i + 1}</span>
                        {products.isLoading ? id : t.upload.removedLink(id)}
                      </li>
                    )
                  }
                  const { link, product } = hit
                  const label = link.seller || (link.item_id ? t.upload.item(link.item_id) : t.upload.noSeller)
                  const note = [product.id !== productId ? j.fromProduct(product.name) : null, link.active ? null : j.linkOff].filter(Boolean).join(' · ')
                  return (
                    <li key={id} className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
                      <span className="w-4 shrink-0 text-center tabular-nums text-muted-foreground">{i + 1}</span>
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate text-sm font-medium">
                          {label}
                          {note && <span className="font-normal text-muted-foreground"> · {note}</span>}
                        </span>
                        <span className="truncate font-mono text-[11px] text-muted-foreground" title={link.url}>{shortUrl(link.url)}</span>
                      </span>
                      <a href={link.url} target="_blank" rel="noreferrer" aria-label={t.upload.openName(label)} title={t.upload.openName(label)} className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/8 hover:text-primary">
                        <ExternalLink className="size-3.5" />
                      </a>
                    </li>
                  )
                })}
              </ol>
            )}
          </section>
        ))}
      </CardContent>
    </Card>
  )
}
