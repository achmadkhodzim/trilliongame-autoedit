/** Jobs page tabs and the jobs query (key + URL). */
import type { Job } from './api.ts'
import type { Range } from './dateRange.ts'

export const JOB_FILTERS = ['all', 'active', 'review', 'ready', 'done', 'failed'] as const
export type JobFilter = (typeof JOB_FILTERS)[number]

export function jobMatches(j: Job, f: JobFilter): boolean {
  switch (f) {
    case 'all': return true
    case 'active': return j.status === 'running' || j.status === 'queued'
    case 'done': return j.status === 'done'
    // a video posted without being marked ready counts as posted, not as waiting for review
    case 'review': return j.status === 'done' && !j.ready && (!j.upload_state || j.upload_state === 'ready')
    case 'ready': return j.status === 'done' && !!j.ready
    case 'failed': return j.status === 'failed' || j.status === 'canceled' || j.status === 'needs_product'
  }
}

/** The tab named by the page's `?filter=`; old links say "attention" for "failed". */
export function filterFromUrl(v: string | null): JobFilter {
  if (v === 'attention') return 'failed'
  return (JOB_FILTERS as readonly string[]).includes(v ?? '') ? (v as JobFilter) : 'all'
}

export type ProductGroup = { id: string | null; name: string | null; jobs: Job[] }

/** The edits per product, in the order the list shows them (newest product first);
 *  edits with no product come last. */
export function groupByProduct(jobs: Job[]): ProductGroup[] {
  const byId = new Map<string, ProductGroup>()
  const none: ProductGroup = { id: null, name: null, jobs: [] }
  for (const j of jobs) {
    if (!j.product_id) {
      none.jobs.push(j)
      continue
    }
    let g = byId.get(j.product_id)
    if (!g) byId.set(j.product_id, (g = { id: j.product_id, name: j.product_name, jobs: [] }))
    g.name ||= j.product_name
    g.jobs.push(j)
  }
  const out = [...byId.values()]
  if (none.jobs.length) out.push(none)
  return out
}

export function tabCounts(jobs: Job[]): Record<JobFilter, number> {
  const out = {} as Record<JobFilter, number>
  for (const f of JOB_FILTERS) out[f] = jobs.filter((j) => jobMatches(j, f)).length
  return out
}

export function jobsQuery(
  product: string | null | undefined,
  range: Range | null,
  q: string,
  account: string | null = null,
): { key: unknown[]; url: string } {
  const text = q.trim()
  if (!range && !text && !account) {
    return product
      ? { key: ['jobs', { product }], url: `/api/jobs?product=${encodeURIComponent(product)}` }
      : { key: ['jobs'], url: '/api/jobs' }
  }
  const p = new URLSearchParams()
  if (product) p.set('product', product)
  if (range) {
    p.set('since', String(range.from))
    p.set('until', String(range.to))
  }
  if (text) p.set('q', text)
  if (account) p.set('account', account)
  const key: Record<string, unknown> = { product: product ?? null, since: range?.from, until: range?.to, q: text }
  if (account) key.account = account
  return { key: ['jobs', key], url: `/api/jobs?${p}` }
}
