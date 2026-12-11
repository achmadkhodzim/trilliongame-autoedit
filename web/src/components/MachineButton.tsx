// Top bar, owner only: a chip icon that opens the machine stats (GPU, NVENC, VRAM, CPU, RAM,
// disk, GPU temp and power). A small dot shows when something runs hot or near full.
import { Cpu } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useState } from 'react'
import { ResourceMonitor, useSystemStats } from '@/components/ResourceMonitor'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

type Load = 'ok' | 'warn' | 'bad'

function machineLoad(d: ReturnType<typeof useSystemStats>['data']): Load {
  if (!d) return 'ok'
  const g = d.gpus[0]
  const pcts = [
    d.cpu,
    (d.ram_used_gb / d.ram_total_gb) * 100,
    ((d.disk_total_gb - d.disk_free_gb) / d.disk_total_gb) * 100,
    g?.mem_used_mb != null && g.mem_total_mb ? (g.mem_used_mb / g.mem_total_mb) * 100 : 0,
  ]
  const top = Math.max(...pcts)
  const temp = g?.temp_c ?? 0
  if (top >= 90 || temp >= 85) return 'bad'
  if (top >= 75 || temp >= 75) return 'warn'
  return 'ok'
}

export function MachineButton() {
  const t = useT().shell.monitor
  const [open, setOpen] = useState(false)
  // a slow check while closed, for the dot; the open panel polls every 2 s itself
  const { data } = useSystemStats(15000)
  const load = machineLoad(data)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          title={t.machine}
          aria-label={load === 'ok' ? t.machine : `${t.machine}: ${t.busy}`}
          className="relative flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Cpu className="size-5" />
          {load !== 'ok' && <span className={cn('absolute right-2 top-2 size-2 rounded-full ring-2 ring-background', load === 'bad' ? 'bg-bad' : 'bg-warn')} />}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={8} className="z-50 w-[30rem] max-w-[calc(100vw-1rem)] text-popover-foreground shadow-m2">
          <p className="sr-only">{t.machine}</p>
          {open && <ResourceMonitor />}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
