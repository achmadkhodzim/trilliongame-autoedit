import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Film, Loader2, Package, Sparkles, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Page, PageHeader, Thumb } from '@/components/common'
import { AccountSelect } from '@/components/AccountSelect'
import { ProductSearch, type ProductHit } from '@/components/ProductSearch'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, timeAgo, upload, type InputVideo, type Job, type Template } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'
import { groupTakes } from '@/lib/takes'
import { cn } from '@/lib/utils'

export default function NewJob() {
  const t = useT()
  const n = t.newJob
  const qc = useQueryClient()
  const canUpload = useMe().data?.role === 'owner' // uploaders start edits from existing takes
  const nav = useNavigate()
  const inputs = useQuery({ queryKey: ['inputs'], queryFn: () => api.get<InputVideo[]>('/api/inputs') })
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api.get<Template[]>('/api/templates') })

  const preset = (useLocation().state as { videos?: string[] } | null)?.videos
  const [videos, setVideos] = useState<string[]>(() => preset ?? [])
  const [picked, setPicked] = useState<ProductHit[]>([])
  const prods = picked.map((p) => p.id)
  const togglePick = (p: ProductHit) =>
    setPicked((cur) => (cur.some((x) => x.id === p.id) ? cur.filter((x) => x.id !== p.id) : [...cur, p]))
  const [link, setLink] = useState('')
  const [template, setTemplate] = useState('default')
  const [up, setUp] = useState<number | null>(null)
  const [showUsed, setShowUsed] = useState(false)
  const [account, setAccount] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const onFiles = async (files: FileList | null) => {
    if (!files?.length || !account) return
    setUp(0)
    try {
      const names = await upload('/api/inputs', Array.from(files), 'files', setUp, { account_id: account })
      await qc.invalidateQueries({ queryKey: ['inputs'] })
      setVideos((v) => [...new Set([...v, ...names])])
      toast.success(n.uploaded(names.length))
    } catch (e) {
      toast.error(n.uploadFailed((e as Error).message))
    } finally {
      setUp(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const start = useMutation({
    mutationFn: () =>
      api.post<Job[]>('/api/jobs', {
        videos,
        product: link.trim() || (prods.length === 1 ? prods[0] : null),
        products: link.trim() ? null : prods,
        template,
      }),
    onSuccess: (jobs) => {
      qc.invalidateQueries({ queryKey: ['jobs'] })
      qc.invalidateQueries({ queryKey: ['products'] })
      toast.success(!link.trim() && !prods.length ? n.queuedDetect(jobs.length) : n.queued(jobs.length))
      nav(jobs.length === 1 ? `/jobs/${jobs[0].id}` : '/jobs')
    },
    onError: (e) => toast.error((e as Error).message),
  })

  const list = (inputs.data || []).filter((v) => showUsed || v.jobs === 0 || videos.includes(v.name))
  const hiddenUsed = (inputs.data || []).filter((v) => v.jobs > 0).length
  const autoMatch = !link.trim() && prods.length > 1
  const autoDetect = !link.trim() && prods.length === 0
  const ready = videos.length > 0
  // select all / none of a set of takes (the whole visible list or one account's group)
  const pickAll = (names: string[], on: boolean) =>
    setVideos((cur) => (on ? [...new Set([...cur, ...names])] : cur.filter((x) => !names.includes(x))))

  return (
    <>
      <PageHeader title={n.title} sub={n.sub} />
      <Page className="grid grid-cols-[minmax(0,1fr)] gap-4 @5xl/main:grid-cols-[minmax(0,1fr)_380px] @5xl/main:items-start">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <Film className="size-4" /> {n.videos}
              {videos.length > 0 && <span className="text-primary">({videos.length})</span>}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3">
            {canUpload && <input
              ref={fileRef}
              type="file"
              accept="video/*,.mov,.mp4,.mkv"
              multiple
              hidden
              onChange={(e) => onFiles(e.target.files)}
            />}
            {canUpload && (
              <div className="grid gap-1">
                <span className="text-xs text-muted-foreground">{n.uploadToAccount}</span>
                <AccountSelect value={account} onChange={setAccount} disabled={up !== null} />
              </div>
            )}
            {canUpload && <button
              disabled={up !== null || !account}
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                onFiles(e.dataTransfer.files)
              }}
              className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-6 text-sm text-muted-foreground hover:border-primary hover:text-foreground"
            >
              {up === null ? (
                <>
                  <Upload className="size-6" />
                  <span>
                    <b className="text-foreground">{n.uploadVideos}</b>
                    {n.fromDevice}
                    {!account && <span className="block text-xs">{n.pickAccountFirst}</span>}
                  </span>
                </>
              ) : (
                <div className="w-full max-w-xs">
                  <p className="mb-2">{n.uploading(Math.round(up * 100))}</p>
                  <Progress value={up * 100} />
                </div>
              )}
            </button>}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
              <span className="mr-auto">{canUpload ? n.orPickInput : n.pickInput}</span>
              {list.length > 0 && (
                <SelectAll names={list.map((v) => v.name)} picked={videos} onChange={pickAll} label={n.selectAll(list.length)} />
              )}
              {hiddenUsed > 0 && (
                <button className="underline" onClick={() => setShowUsed(!showUsed)}>
                  {showUsed ? n.hideEdited : n.showEdited(hiddenUsed)}
                </button>
              )}
            </div>
            <div className="grid max-h-80 gap-1.5 overflow-y-auto">
              {list.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">{n.noNewVideos}</p>}
              {groupTakes(list, t.takes.noAccount).map((g) => (
                <div key={g.account_id ?? 'none'} className="grid gap-1.5">
                  <div className="sticky top-0 z-10 bg-card py-1 text-xs font-medium text-muted-foreground">
                    <SelectAll
                      names={g.takes.map((v) => v.name)}
                      picked={videos}
                      onChange={pickAll}
                      label={`${g.account_name} (${g.takes.length})`}
                      aria={n.selectAccount(g.account_name)}
                    />
                  </div>
                  {g.takes.map((v) => {
                const on = videos.includes(v.name)
                return (
                  <button
                    key={v.name}
                    onClick={() => setVideos(on ? videos.filter((x) => x !== v.name) : [...videos, v.name])}
                    className={cn(
                      'flex items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm',
                      on ? 'border-primary bg-primary/10' : 'hover:bg-accent',
                    )}
                  >
                    <span className={cn('flex size-5 shrink-0 items-center justify-center rounded border', on && 'border-primary bg-primary text-primary-foreground')}>
                      {on && <Check className="size-3.5" />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{v.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {v.size_mb} MB, {timeAgo(v.modified)}
                      {v.jobs > 0 && n.editedTimes(v.jobs)}
                    </span>
                  </button>
                )
              })}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <div className="grid gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Package className="size-4" /> {n.product}
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <Input
                placeholder={n.pasteShopee}
                value={link}
                onChange={(e) => setLink(e.target.value)}
                inputMode="url"
              />
              <p className="text-xs text-muted-foreground">
                {link.trim() ? n.linkAdded : n.linkOptional}
              </p>
              {!link.trim() && (
                <div className="grid gap-2">
                  {picked.length > 0 && (
                    <ul className="flex flex-wrap gap-1.5">
                      {picked.map((p) => (
                        <li key={p.id} className="flex items-center gap-1.5 rounded-md border border-primary bg-primary/10 py-1 pr-1 pl-1 text-xs">
                          <Thumb src={p.has_photo ? `/api/products/${p.id}/photo` : null} className="size-6 rounded" />
                          <span className="max-w-40 truncate font-medium">{p.name || p.id}</span>
                          <button type="button" aria-label={n.removeName(p.name || p.id)} onClick={() => togglePick(p)} className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground">
                            <X className="size-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <ProductSearch onPick={togglePick} selected={prods} placeholder={n.pickProducts} />
                </div>
              )}
              {autoDetect && (
                <p className="flex items-center gap-1.5 rounded-md bg-primary/10 px-2.5 py-1.5 text-xs text-primary">
                  <Sparkles className="size-3.5" /> {n.autoDetect}
                </p>
              )}
              {autoMatch && (
                <p className="flex items-center gap-1.5 rounded-md bg-primary/10 px-2.5 py-1.5 text-xs text-primary">
                  <Sparkles className="size-3.5" /> {n.autoMatch}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{n.styleTemplate}</CardTitle>
            </CardHeader>
            <CardContent>
              <Select value={template} onValueChange={setTemplate}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(templates.data || []).map((tpl) => (
                    <SelectItem key={tpl.name} value={tpl.name}>
                      {tpl.name === 'default' ? n.defaultTemplate : tpl.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          <Button size="lg" disabled={!ready || start.isPending} onClick={() => start.mutate()} className="h-12 text-base">
            {start.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {start.isPending && link.trim() ? n.readingLink : n.start(videos.length)}
          </Button>
        </div>
      </Page>
    </>
  )
}

/** A checkbox that picks all of `names`, or none when they are all picked; dashed when some are. */
function SelectAll({ names, picked, onChange, label, aria }: {
  names: string[]
  picked: string[]
  onChange: (names: string[], on: boolean) => void
  label: string
  aria?: string
}) {
  const n = names.filter((x) => picked.includes(x)).length
  const all = n > 0 && n === names.length
  return (
    <label className="flex cursor-pointer items-center gap-2 hover:text-foreground">
      <input
        type="checkbox"
        className="size-4 accent-primary"
        checked={all}
        ref={(el) => {
          if (el) el.indeterminate = n > 0 && !all
        }}
        onChange={() => onChange(names, !all)}
        aria-label={aria}
      />
      {label}
    </label>
  )
}
