import type { Engine } from '@/lib/stepEngines'
import { cn } from '@/lib/utils'

const BG: Record<Engine, string> = { ai: 'bg-eng-ai', gpu: 'bg-eng-gpu', nvenc: 'bg-eng-nvenc', cpu: 'bg-eng-cpu' }

/** A step's colour: what it runs on. A second engine sits as a small dot at its lower right. */
export function EngineDot({ engines, className }: { engines: Engine[]; className?: string }) {
  const [a, b] = engines
  if (!a) return null
  return (
    <span aria-hidden className={cn('relative inline-block size-2.5 shrink-0 rounded-full', BG[a], className)}>
      {b && <span className={cn('absolute -right-1.5 -bottom-1 size-2 rounded-full ring-2 ring-card', BG[b])} />}
    </span>
  )
}
