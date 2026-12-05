import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, UploadCloud } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Empty, Page, PageHeader } from '@/components/common'
import { DownloadButton, NeedsAccount } from '@/components/DownloadButton'
import { PLATFORM_NAMES, ReportPanel } from '@/components/upload/ReportPanel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, type Platform, type UploadList, type UploadVideo } from '@/lib/api'

const STATES = [
  { value: 'all', label: 'All' },
  { value: 'ready', label: 'Ready' },
  { value: 'shopee', label: 'Shopee only' },
  { value: 'tiktok', label: 'TikTok only' },
  { value: 'both', label: 'Both' },
]
const STATE_LABEL: Record<UploadVideo['state'], string> = { ready: 'Ready', shopee: 'Shopee only', tiktok: 'TikTok only', both: 'Both' }

/** "10:12", or "6 Dec 10:12" when it was not today. */
function when(ts: number): string {
  const d = new Date(ts * 1000)
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${t}`
}

export default function Upload() {
  const qc = useQueryClient()
  const [account, setAccount] = useState('all')
  const [state, setState] = useState('ready')
  const [report, setReport] = useState<{ id: string; platform: Platform } | null>(null)
  const { data, isLoading, error } = useQuery({
    queryKey: ['upload', account, state],
    queryFn: () => {
      const q = new URLSearchParams()
      if (account !== 'all') q.set('account', account)
      if (state !== 'all') q.set('state', state)
      return api.get<UploadList>(`/api/upload${q.size ? `?${q}` : ''}`)
    },
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ['upload'] })
  const videos = data?.videos ?? []
  const open = videos.find((v) => v.id === report?.id)

  return (
    <>
      <PageHeader title="Upload" sub="Download finished videos and report where they were posted" />
      <Page className="grid gap-4">
        <div className="flex flex-wrap gap-2">
          <Select value={account} onValueChange={setAccount}>
            <SelectTrigger className="w-44" aria-label="Account">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All accounts</SelectItem>
              {(data?.accounts ?? []).map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={state} onValueChange={setState}>
            <SelectTrigger className="w-40" aria-label="State">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATES.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {error && <p className="text-sm text-bad">{(error as Error).message}</p>}
        {data && videos.length === 0 && (
          <Empty icon={<UploadCloud className="size-8" />} title="Nothing to upload">
            Videos marked ready to upload show up here.
          </Empty>
        )}
        <ul className="grid gap-3">
          {videos.map((v) => (
            <li key={v.id}>
              <Row video={v} onDone={refresh} onReport={(platform) => setReport({ id: v.id, platform })} />
            </li>
          ))}
        </ul>
      </Page>
      {open && report && <ReportPanel key={`${open.id}-${report.platform}`} video={open} platform={report.platform} limit={data?.limits[report.platform] ?? null} onClose={() => setReport(null)} onSaved={refresh} />}
    </>
  )
}

function Row({ video: v, onDone, onReport }: { video: UploadVideo; onDone: () => void; onReport: (p: Platform) => void }) {
  const dl = v.downloads
  return (
    <Card>
      <CardContent className="grid gap-3 pt-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/jobs/${v.id}`} className="font-mono text-sm font-medium hover:text-primary">
              {v.video_id ?? v.id}
            </Link>
            <Badge variant="secondary">{STATE_LABEL[v.state]}</Badge>
          </div>
          <p className="truncate text-sm">{v.product_name || 'No product'}</p>
          <p className="text-xs text-muted-foreground">
            {v.account_name ?? <NeedsAccount />}
            {' · '}
            {dl.count > 0 && dl.last_at ? `downloaded by ${dl.last_by ?? 'someone'} ${when(dl.last_at)}${dl.count > 1 ? ` (${dl.count} times)` : ''}` : 'Not downloaded yet'}
          </p>
          <div className="flex flex-wrap gap-x-3 text-xs">
            {(Object.entries(v.posts) as [Platform, NonNullable<UploadVideo['posts'][Platform]>][]).map(([p, r]) => (
              <a key={p} href={r.video_url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-muted-foreground hover:text-primary" title={`Reported by ${r.reported_by_name} ${when(r.reported_at)}`}>
                {PLATFORM_NAMES[p]} <ExternalLink className="size-3" />
              </a>
            ))}
          </div>
        </div>
        {v.account_id && (
          <div className="grid gap-2 sm:grid-cols-[auto_auto_auto] md:w-auto">
            <DownloadButton job={{ id: v.id, status: v.status, n_thumbs: v.has_cover ? 1 : 0, download_name: v.download_name }} onDone={onDone} />
            {(['shopee', 'tiktok'] as Platform[]).map((p) => (
              <Button key={p} variant={v.posts[p] ? 'secondary' : 'outline'} className="self-start" onClick={() => onReport(p)}>
                {v.posts[p] ? `Edit ${PLATFORM_NAMES[p]}` : `Report ${PLATFORM_NAMES[p]}`}
              </Button>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
