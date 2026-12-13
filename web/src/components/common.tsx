import { CircleDashed, Eye, Clapperboard, Loader2, XCircle, Ban, ImageOff, PackageSearch, Upload } from 'lucide-react'
import { useContext, type ReactNode } from 'react'
import { AccountPicker } from '@/components/AccountPicker'
import { MachineButton } from '@/components/MachineButton'
import { ActivityPill } from '@/components/ActivityPill'
import { NotificationBell } from '@/components/NotificationBell'
import { ThemeToggle } from '@/components/ThemeToggle'
import { Badge } from '@/components/ui/badge'
import { stepLabel, type Job } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'
import { SidebarCollapsed } from '@/lib/sidebar'
import { cn } from '@/lib/utils'

export function PageHeader({ title, sub, children, className, titleClassName }: { title: string; sub?: ReactNode; children?: ReactNode; className?: string; titleClassName?: string }) {
  const role = useMe().data?.role
  const collapsed = useContext(SidebarCollapsed)
  const feed = role === 'owner' || role === 'uploader' // other roles get 403 on the event feed
  return (
    <header className="sticky top-0 z-30 bg-background/95 backdrop-blur pt-[env(safe-area-inset-top)]">
      <div className={cn('mx-auto flex max-w-5xl items-center gap-3 px-4 py-3 md:px-6', className)}>
        <div className={cn('min-w-16 flex-1', titleClassName)}>
          <h1 className="truncate text-[1.375rem] leading-7 font-medium">{title}</h1>
          {sub && <p className="truncate text-xs text-muted-foreground" title={typeof sub === 'string' ? sub : undefined}>{sub}</p>}
        </div>
        {children}
        {role && collapsed && <AccountPicker className="hidden w-44 md:flex" />}
        {role === 'owner' && <MachineButton />}
        <ThemeToggle />
        {feed && <ActivityPill />}
        {feed && <NotificationBell />}
      </div>
      {role && (
        <div className="mx-auto max-w-5xl px-4 pb-2 md:hidden">
          <AccountPicker />
        </div>
      )}
    </header>
  )
}

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mx-auto max-w-5xl px-4 py-4 md:px-6 md:py-6', className)}>{children}</div>
}

export function StatusBadge({ job }: { job: Job }) {
  const t = useT().common
  const s = job.status
  if (s === 'running')
    return (
      <Badge className="gap-1 bg-run/15 text-run border-run/30">
        <Loader2 className="size-3 animate-spin" />
        {stepLabel(job.step, t.running)}
      </Badge>
    )
  if (s === 'queued')
    return (
      <Badge variant="outline" className="gap-1">
        <CircleDashed className="size-3" /> {t.queued}
      </Badge>
    )
  if (s === 'done' && job.ready)
    return (
      <Badge className="gap-1 bg-primary/15 text-primary border-primary/30">
        <Upload className="size-3" /> {t.readyToUpload}
      </Badge>
    )
  if (s === 'done')
    return (
      <Badge className="gap-1 bg-warn/15 text-warn border-warn/30">
        <Eye className="size-3" /> {t.statusDone}
      </Badge>
    )
  if (s === 'needs_product')
    return (
      <Badge className="gap-1 bg-warn/15 text-warn border-warn/30">
        <PackageSearch className="size-3" /> {t.needsLink}
      </Badge>
    )
  if (s === 'failed')
    return (
      <Badge className="gap-1 bg-bad/15 text-bad border-bad/30">
        <XCircle className="size-3" /> {t.failed}
      </Badge>
    )
  return (
    <Badge variant="outline" className="gap-1 text-muted-foreground">
      <Ban className="size-3" /> {t.canceled}
    </Badge>
  )
}

export function Thumb({ src, className, alt = '' }: { src?: string | null; className?: string; alt?: string }) {
  if (!src)
    return (
      <div className={cn('flex items-center justify-center bg-muted text-muted-foreground', className)}>
        <ImageOff className="size-5" />
      </div>
    )
  return <img src={src} alt={alt} loading="lazy" className={cn('object-cover bg-muted', className)} />
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-10 text-center">
      <div className="text-muted-foreground">{icon}</div>
      <p className="font-medium">{title}</p>
      {children}
    </div>
  )
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('grid gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        {hint && <span className="text-xs text-muted-foreground tabular-nums">{hint}</span>}
      </div>
      {children}
    </div>
  )
}

export function jobThumbUrl(job: Pick<Job, 'id' | 'n_thumbs' | 'chosen_thumb' | 'updated'>): string | null {
  if (!job.n_thumbs) return null
  const n = job.chosen_thumb ?? 0
  return `/api/jobs/${job.id}/thumb/${n}?v=${Math.floor(job.updated)}`
}

export function Logo() {
  return (
    <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
      <Clapperboard className="size-4" />
    </span>
  )
}
