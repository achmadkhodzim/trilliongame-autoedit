import { useQuery } from '@tanstack/react-query'
import { Copy, ExternalLink, Target } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Thumb } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { accountParam, useActiveAccount } from '@/lib/activeAccount'
import { api, type LinkTask } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { useT } from '@/lib/i18n'

const FIRST = 4

/** The query of open tasks for the active account (shared by every page that shows them). */
function useTasks(enabled = true) {
  const [active] = useActiveAccount()
  const account = accountParam(active)
  return useQuery({
    queryKey: ['tasks', account, false],
    queryFn: () => api.get<LinkTask[]>(`/api/tasks${account ? `?account=${encodeURIComponent(account)}` : ''}`),
    enabled,
    staleTime: 30000,
  })
}

/** The owner's video tasks as talents and uploaders see them; nothing when there are none.
 *  Talents record the product; uploaders and the owner also get the link to copy. */
export function TaskList({ talent = false }: { talent?: boolean }) {
  const t = useT().tasks
  const q = useTasks()
  const [all, setAll] = useState(false)
  const rows = q.data ?? []
  if (!rows.length) return null
  const shown = all ? rows : rows.slice(0, FIRST)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Target className="size-4 text-primary" /> {t.title}
        </CardTitle>
        <p className="text-xs text-muted-foreground">{talent ? t.subTalent : t.subUploader}</p>
      </CardHeader>
      <CardContent className="grid gap-2">
        {shown.map((x) => <TaskRow key={x.id} task={x} talent={talent} />)}
        {rows.length > FIRST && (
          <Button variant="ghost" size="sm" className="justify-self-start max-md:h-11" onClick={() => setAll(!all)}>
            {all ? t.less : t.more(rows.length - FIRST)}
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

function TaskRow({ task, talent }: { task: LinkTask; talent: boolean }) {
  const t = useT().tasks
  const lk = task.link
  const name = task.product?.name || task.product_name || ''
  const listing = lk?.item_title || task.title || lk?.seller || ''
  const copy = async () => {
    if (lk && (await copyText(lk.url))) toast.success(t.copied)
  }
  return (
    <div className="flex items-center gap-3 rounded-xl border p-2.5">
      <Thumb src={lk?.image} className="size-14 shrink-0 rounded-lg" />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="truncate text-sm font-medium">{name || listing}</p>
        <p className="truncate text-xs text-muted-foreground">
          {[name && listing !== name ? listing : '', lk?.seller && lk.seller !== listing ? lk.seller : '', task.account_name || t.allAccounts].filter(Boolean).join(' · ')}
        </p>
        {task.note && <p className="text-xs">{task.note}</p>}
        <div className="flex items-center gap-2">
          <Progress value={Math.min(100, (task.progress / task.target) * 100)} className="h-1.5 max-w-40" />
          <span className="shrink-0 text-xs tabular-nums whitespace-nowrap text-muted-foreground">{t.progress(task.progress, task.target)}</span>
        </div>
      </div>
      {!talent && lk && (
        <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
          <Button variant="ghost" size="icon" className="max-md:size-11" title={t.copyLink} aria-label={t.copyLink} onClick={copy}>
            <Copy />
          </Button>
          <Button variant="ghost" size="icon" className="max-md:size-11" asChild>
            <a href={lk.url} target="_blank" rel="noreferrer" title={t.openShop} aria-label={t.openShop}>
              <ExternalLink />
            </a>
          </Button>
        </div>
      )}
    </div>
  )
}
