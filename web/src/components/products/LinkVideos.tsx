import { useQueries, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { jobThumbUrl, Thumb } from '@/components/common'
import { accountParam, useActiveAccount } from '@/lib/activeAccount'
import { api, type LinkVideo, type ProductLink } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { jobsOfLink, linksByJob, newestVideos } from '@/lib/linkList'
import { linkName } from '@/lib/links'
import { useMe } from '@/lib/me'
import { canOpen } from '@/lib/roles'

/** What "See all" narrows the product's Videos section to: one link's videos. */
export interface LinkFilter {
  linkId: string
  label: string
  jobIds: Set<string> // this product's videos carrying the link
  others: number // videos of other products carrying it (not in the Videos section)
}

/** The videos posted with one link, newest first, for the active account. */
export function useLinkVideos(linkId: string, enabled: boolean) {
  const [active] = useActiveAccount()
  const account = accountParam(active)
  return useQuery({
    queryKey: ['link-videos', linkId, account],
    queryFn: () => api.get<LinkVideo[]>(`/api/links/${linkId}/videos${account ? `?account=${encodeURIComponent(account)}` : ''}`),
    enabled,
  })
}

/** Which of these links each video was posted with (job id -> links), sharing the cache with useLinkVideos. */
export function useLinksByJob(all: ProductLink[]) {
  const links = all.filter((l) => l.videos !== 0) // only links some video was posted with
  const [active] = useActiveAccount()
  const account = accountParam(active)
  const qs = useQueries({
    queries: links.map((l) => ({
      queryKey: ['link-videos', l.id, account],
      queryFn: () => api.get<LinkVideo[]>(`/api/links/${l.id}/videos${account ? `?account=${encodeURIComponent(account)}` : ''}`),
    })),
  })
  return linksByJob(links, qs.map((q) => q.data))
}

/** A link's newest videos as one row of 9:16 thumbnails, with "See all n" when there are more. */
export function LinkVideos({ link, productId, onSeeAll }: { link: ProductLink; productId: string; onSeeAll: (f: LinkFilter) => void }) {
  const t = useT()
  const p = t.products
  const role = useMe().data?.role
  const openable = !!role && canOpen(role, '/jobs/x') // admins see the list but have no video pages
  const q = useLinkVideos(link.id, true)
  if (q.isLoading) return <p className="text-sm text-muted-foreground">{t.common.loading}</p>
  if (q.error) return <p className="text-sm text-bad">{(q.error as Error).message}</p>
  const all = q.data ?? []
  if (all.length === 0) return <p className="text-sm text-muted-foreground">{p.linkVideosNone}</p>
  const { shown, total } = newestVideos(all)
  const mine = all.filter((v) => v.product_id === productId)
  return (
    <div className="grid gap-2">
      <ul className="flex gap-3 overflow-x-auto pb-1">
        {shown.map((v) => {
          const other = v.product_id !== productId ? p.videoOfProduct(v.product_name || v.product_id || '?') : null
          const body = (
            <>
              <Thumb src={jobThumbUrl({ id: v.job_id, n_thumbs: v.n_thumbs, chosen_thumb: v.chosen_thumb, updated: v.updated })} className="aspect-[9/16] w-full rounded-md" />
              <span className="truncate text-xs font-medium">{v.video_id ?? v.video_name}</span>
              {other && <span className="truncate text-xs text-muted-foreground">{other}</span>}
            </>
          )
          return (
            <li key={v.job_id} className="w-20 shrink-0 md:w-24">
              {openable ? <Link to={`/jobs/${v.job_id}`} className="grid gap-1 rounded-lg hover:text-primary">{body}</Link> : <div className="grid gap-1">{body}</div>}
            </li>
          )
        })}
      </ul>
      {total > shown.length && (
        <button
          type="button"
          className="flex h-11 w-fit items-center text-sm text-primary hover:underline md:h-10"
          onClick={() => onSeeAll({ linkId: link.id, label: linkName(link, t), jobIds: jobsOfLink(mine), others: jobsOfLink(all).size - jobsOfLink(mine).size })}
        >
          {p.seeAllVideos(total)}
        </button>
      )}
    </div>
  )
}
