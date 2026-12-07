import { useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Loader2, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { api, type SocialPlatform, type UploadVideo } from '@/lib/api'
import { CAPTION_PLATFORMS, copyText, PLATFORM_NAME } from '@/lib/caption'
import { captionSource, copyPayload, counterText, isOverLimit } from '@/lib/captionPanel'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const COPIED_MS = 2000
const TAB = 'h-11 rounded-full px-4 text-sm font-semibold md:h-10'

/** The caption of one video: a tab per platform, an editable box, a source chip, a counter, copy and rewrite.
 *  With `only` (the report dialog): that platform's caption and copy, no tabs and no rewrite. */
export function CaptionPanel({ v, only }: { v: UploadVideo; only?: SocialPlatform }) {
  const t = useT()
  const c = t.upload.caption
  const qc = useQueryClient()
  const [picked, setPlatform] = useState<SocialPlatform>('tiktok')
  const platform = only ?? picked
  // Edits live per platform; a new server text for a platform replaces that platform's edits.
  const [edits, setEdits] = useState<Partial<Record<SocialPlatform, { base: string | undefined; text: string }>>>({})
  const [copied, setCopied] = useState<SocialPlatform | null>(null)
  const [rewriting, setRewriting] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const info = v.social
  const server = info.platforms[platform]?.text
  const edit = edits[platform]
  const text = edit && edit.base === server ? edit.text : (server ?? '')
  const source = captionSource(info, platform)
  const making = source.kind === 'making'
  const name = PLATFORM_NAME[platform]

  const copy = async (e: MouseEvent<HTMLButtonElement>) => {
    if (!(await copyText(text, { within: e.currentTarget.closest<HTMLElement>('[role=dialog]') }))) {
      toast.error(c.copyFailed)
      return
    }
    setCopied(platform)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(null), COPIED_MS)
    api.post(`/api/jobs/${v.id}/social/copied`, copyPayload(platform, text)).catch(() => {})
  }
  const rewrite = async () => {
    setRewriting(true)
    try {
      await api.post(`/api/jobs/${v.id}/social`, {})
      await qc.invalidateQueries({ queryKey: ['upload'] })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setRewriting(false)
    }
  }

  return (
    <div className="grid gap-3">
      {!only && (
      <div role="tablist" className="flex flex-wrap gap-2">
        {CAPTION_PLATFORMS.map((p) => (
          <Button key={p} role="tab" aria-selected={p === platform} variant={p === platform ? 'default' : 'outline'} className={TAB} onClick={() => setPlatform(p)}>
            {PLATFORM_NAME[p]}
          </Button>
        ))}
        <Button role="tab" aria-selected={false} aria-disabled="true" tabIndex={-1} variant="outline" className={cn(TAB, 'cursor-not-allowed opacity-40')} onClick={(e) => e.preventDefault()}>
          {c.metaSoon}
        </Button>
      </div>
      )}

      {source.kind === 'none' ? (
        <p className="text-sm text-muted-foreground">{c.none}</p>
      ) : (
        <>
          <Textarea
            aria-label={c.box}
            value={text}
            rows={only ? 5 : 7}
            className="text-base md:text-sm"
            onChange={(e) => setEdits((s) => ({ ...s, [platform]: { base: server, text: e.target.value } }))}
          />
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-muted-foreground">
              {making && <Loader2 className="size-3 animate-spin" />}
              {source.kind === 'making' ? c.making : source.kind === 'ai' ? (source.model ? c.ai(source.model) : 'AI') : c.template}
            </span>
            <span className={cn('tabular-nums', isOverLimit(text, platform) ? 'font-semibold text-bad' : 'text-muted-foreground')}>{counterText(text, platform)}</span>
          </div>
        </>
      )}

      <div className={cn('grid gap-2', !only && 'sm:grid-cols-2')}>
        {source.kind !== 'none' && (
          <Button className="h-11 md:h-10" onClick={copy} disabled={!text}>
            {copied === platform ? <Check /> : <Copy />}
            {copied === platform ? c.copied : c.copy(name)}
          </Button>
        )}
        {!only && (
          <Button variant="outline" className="h-11 md:h-10" onClick={rewrite} disabled={making || rewriting}>
            <RefreshCw className={cn(rewriting && 'animate-spin')} />
            {c.regenerate}
          </Button>
        )}
      </div>
      <p aria-live="polite" className="min-h-4 text-xs text-ok">
        {copied === platform ? c.copiedLine(name) : ''}
      </p>
    </div>
  )
}
