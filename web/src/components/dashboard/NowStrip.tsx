import { Link } from 'react-router-dom'
import { type Stages } from '@/lib/daybook'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

interface Cell {
  key: string
  label: string
  value: number
  note?: string
  to?: string
  anchor?: string
}

const BOX = 'flex min-h-11 flex-col justify-center rounded-xl border bg-card px-3 py-2'

/** The six stage numbers; links on the live strip, plain numbers for "waiting then". */
export function StageTiles({ stages, links = true, className }: { stages: Stages; links?: boolean; className?: string }) {
  const d = useT().dashboard
  const cells: Cell[] = [
    { key: 'new', label: d.strip.newTakes, value: stages.new_takes, anchor: 'take-queue' },
    { key: 'editing', label: d.strip.editing, value: stages.editing, to: '/jobs?filter=active' },
    { key: 'review', label: d.strip.toReview, value: stages.to_review, note: stages.failed > 0 ? d.strip.failedNote(stages.failed) : undefined, to: '/jobs?filter=review' },
    { key: 'ready', label: d.strip.ready, value: stages.ready, to: '/upload?state=ready' },
    { key: 'shopee', label: d.strip.shopeeOnly, value: stages.shopee_only, to: '/upload?state=shopee' },
    { key: 'tiktok', label: d.strip.tiktokOnly, value: stages.tiktok_only, to: '/upload?state=tiktok' },
  ]
  return (
    <div className={cn('grid grid-cols-2 gap-2 @3xl/main:grid-cols-6', className)}>
      {cells.map((c) => {
        const body = (
          <>
            <span className="text-xs leading-tight text-muted-foreground">{c.label}</span>
            <span className="font-mono text-xl font-semibold tabular-nums">{c.value}</span>
            {c.note && <span className="text-[11px] text-bad">{c.note}</span>}
          </>
        )
        if (!links || (c.anchor && c.value === 0)) return <div key={c.key} className={BOX}>{body}</div>
        const cls = cn(BOX, 'transition hover:border-primary/60')
        return c.anchor ? (
          <a
            key={c.key}
            href={`#${c.anchor}`}
            className={cls}
            onClick={(e) => {
              const el = document.getElementById(c.anchor!)
              if (el) {
                e.preventDefault()
                el.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
            }}
          >
            {body}
          </a>
        ) : (
          <Link key={c.key} to={c.to!} className={cls}>
            {body}
          </Link>
        )
      })}
    </div>
  )
}

export function NowStrip({ stages }: { stages: Stages }) {
  return <StageTiles stages={stages} />
}
