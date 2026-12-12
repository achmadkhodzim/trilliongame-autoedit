import { useQuery } from '@tanstack/react-query'
import { Loader2, SearchX, Target, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Empty, Page, PageHeader } from '@/components/common'
import { Segmented } from '@/components/Segmented'
import { MakeTasksDialog } from '@/components/research/MakeTasksDialog'
import { OwnerTasks } from '@/components/research/OwnerTasks'
import { ResearchFilters } from '@/components/research/ResearchFilters'
import { ResearchCards, ResearchTable } from '@/components/research/ResearchTable'
import { Button } from '@/components/ui/button'
import { accountParam, useActiveAccount } from '@/lib/activeAccount'
import { api, type ResearchLink } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { DEFAULT_FILTER, DEFAULT_SORT, loadState, matches, pickedShown, sortRows, STATE_KEY, untapped, type ResearchFilter, type ResearchSort } from '@/lib/research'
import { useIsMd } from '@/lib/useIsMd'

type Tab = 'research' | 'tasks'

/** Riset produk (owner only): every seller link with its numbers, filtered by combined
 *  criteria, and the video tasks made from the picked ones. */
export default function Research() {
  const r = useT().research
  const md = useIsMd()
  const [tab, setTab] = useState<Tab>(() => (sessionStorage.getItem('research.tab') === 'tasks' ? 'tasks' : 'research'))
  const [state, setState] = useState(() => loadState(localStorage.getItem(STATE_KEY)))
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [making, setMaking] = useState(false)
  const [active] = useActiveAccount()
  const account = accountParam(active)
  const q = useQuery({
    queryKey: ['research', account],
    queryFn: () => api.get<ResearchLink[]>(`/api/research/links${account ? `?account=${encodeURIComponent(account)}` : ''}`),
    enabled: tab === 'research',
  })
  useEffect(() => localStorage.setItem(STATE_KEY, JSON.stringify(state)), [state])
  useEffect(() => sessionStorage.setItem('research.tab', tab), [tab])
  const [now] = useState(() => Math.floor(Date.now() / 1000))
  const all = useMemo(() => q.data ?? [], [q.data])
  const rows = useMemo(() => sortRows(all.filter((l) => matches(l, state.filter, now)), state.sort), [all, state, now])
  const setFilter = (filter: ResearchFilter) => setState((s) => ({ ...s, filter }))
  const setSort = (sort: ResearchSort) => setState((s) => ({ ...s, sort }))
  const pick = (ids: string[], on: boolean) =>
    setPicked((cur) => {
      const next = new Set(cur)
      for (const id of ids) if (on) next.add(id); else next.delete(id)
      return next
    })
  const view = { rows, sort: state.sort, onSort: setSort, picked, onPick: pick, now }
  const chosen = pickedShown(rows, picked) // hidden or turned-off picks don't become tasks
  return (
    <>
      <PageHeader className="max-w-7xl" title={r.title} sub={r.sub} />
      <Page className="grid max-w-7xl gap-4 pb-28">
        <Segmented<Tab>
          label={r.title}
          value={tab}
          onChange={setTab}
          options={[{ value: 'research', label: r.tabResearch }, { value: 'tasks', label: r.tabTasks }]}
          className="max-w-xs"
        />
        {tab === 'tasks' ? (
          <OwnerTasks />
        ) : (
          <>
            <ResearchFilters
              filter={state.filter}
              onChange={setFilter}
              onUntapped={() => setState(untapped(state.filter))}
              onReset={() => setState({ filter: DEFAULT_FILTER, sort: DEFAULT_SORT })}
            />
            {q.isLoading ? (
              <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" />
            ) : !all.length ? (
              <Empty icon={<SearchX className="size-8" />} title={r.noLinks} />
            ) : (
              <>
                <p className="text-sm text-muted-foreground tabular-nums">{r.count(rows.length, all.length)}</p>
                {!rows.length ? (
                  <Empty icon={<SearchX className="size-8" />} title={r.emptyTitle}>
                    <p className="text-sm text-muted-foreground">{r.emptyHint}</p>
                  </Empty>
                ) : md ? (
                  <ResearchTable {...view} />
                ) : (
                  <ResearchCards {...view} />
                )}
              </>
            )}
          </>
        )}
      </Page>
      {tab === 'research' && chosen.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-4 md:bottom-6 md:left-auto md:right-6 md:px-0">
          <div className="flex items-center gap-2 rounded-full border bg-card py-1.5 pr-1.5 pl-4 shadow-m3">
            <span className="text-sm font-medium tabular-nums">{r.picked(chosen.length)}</span>
            <Button variant="ghost" size="icon" className="size-11 md:size-9" title={r.clear} aria-label={r.clear} onClick={() => setPicked(new Set())}>
              <X />
            </Button>
            <Button className="h-11 rounded-full md:h-10" onClick={() => setMaking(true)}>
              <Target /> {r.makeTasks}
            </Button>
          </div>
        </div>
      )}
      {making && (
        <MakeTasksDialog
          linkIds={chosen}
          onClose={() => setMaking(false)}
          onDone={() => {
            setMaking(false)
            setPicked(new Set())
          }}
        />
      )}
    </>
  )
}
