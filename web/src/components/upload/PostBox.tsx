import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { NeedsAccount } from '@/components/DownloadButton'
import { ReportButtons } from '@/components/upload/ReportButtons'
import { ReportPanel } from '@/components/upload/ReportPanel'
import { api, type Job, type Platform, type UploadList, type UploadVideo } from '@/lib/api'
import { useT } from '@/lib/i18n'

/** One video's row of the upload list. Shares the ['upload'] key prefix with the Upload page,
 *  so a saved report refreshes both. */
function useUploadRow(jobId: string): { video: UploadVideo | undefined; limits: Record<Platform, number | null> | undefined; isLoading: boolean } {
  const { data, isLoading } = useQuery({ queryKey: ['upload', 'all', 'all'], queryFn: () => api.get<UploadList>('/api/upload') })
  return { video: data?.videos.find((v) => v.id === jobId), limits: data?.limits, isLoading }
}

/** "Report where it's posted": the Shopee / TikTok buttons and their report panel, for one video. */
export function PostBox({ job }: { job: Pick<Job, 'id' | 'account_id'> }) {
  const t = useT()
  const qc = useQueryClient()
  const { video, limits } = useUploadRow(job.id)
  const [platform, setPlatform] = useState<Platform | null>(null)
  if (!job.account_id) return <NeedsAccount />
  if (!video) return null
  return (
    <div className="grid gap-2">
      <p className="text-xs text-muted-foreground">{t.jobDetail.reportWhere}</p>
      <div className="grid grid-cols-2 gap-2">
        <ReportButtons v={video} lit={null} onReport={setPlatform} />
      </div>
      {platform && (
        <ReportPanel
          key={platform}
          video={video}
          platform={platform}
          limit={limits?.[platform] ?? null}
          onClose={() => setPlatform(null)}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['upload'] })
            qc.invalidateQueries({ queryKey: ['jobs'] })
          }}
        />
      )}
    </div>
  )
}
