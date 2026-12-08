import { useQuery } from '@tanstack/react-query'
import { Cpu, Gauge, HardDrive, MemoryStick, Thermometer, Zap } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { EngineDot } from '@/components/EngineDot'
import { Card, CardContent } from '@/components/ui/card'
import { api } from '@/lib/api'
import { fmtNumber, useT } from '@/lib/i18n'
import type { Engine } from '@/lib/stepEngines'
import { cn } from '@/lib/utils'

interface Gpu {
  name: string
  util: number | null
  encoder: number | null
  decoder: number | null
  mem_used_mb: number | null
  mem_total_mb: number | null
  temp_c: number | null
  power_w: number | null
}
interface SystemStats {
  cpu: number
  cpu_count: number
  ram_used_gb: number
  ram_total_gb: number
  disk_free_gb: number
  disk_total_gb: number
  gpus: Gpu[]
}

const HISTORY = 60 // samples kept for the sparklines (2 s each = 2 min)

export function useSystemStats(interval = 2000) {
  const q = useQuery({
    queryKey: ['system'],
    queryFn: () => api.get<SystemStats>('/api/system'),
    refetchInterval: interval,
    refetchIntervalInBackground: false,
  })
  const hist = useRef<{ cpu: number[]; gpu: number[]; nvenc: number[] }>({ cpu: [], gpu: [], nvenc: [] })
  const [, bump] = useState(0)
  useEffect(() => {
    const d = q.data
    if (!d) return
    const g = d.gpus[0]
    const h = hist.current
    const push = (a: number[], v: number) => (a.push(v), a.length > HISTORY && a.shift())
    push(h.cpu, d.cpu)
    push(h.gpu, g?.util ?? 0)
    push(h.nvenc, g?.encoder ?? 0)
    bump((n) => n + 1)
  }, [q.dataUpdatedAt]) // eslint-disable-line react-hooks/exhaustive-deps
  return { data: q.data, hist: hist.current, error: q.error }
}

function tone(p: number) {
  return p >= 90 ? 'bg-bad' : p >= 70 ? 'bg-warn' : 'bg-primary'
}

function Meter({ icon, label, pct, value, spark, dot }: { icon: ReactNode; label: string; pct: number; value: string; spark?: number[]; dot?: Engine }) {
  const p = Math.max(0, Math.min(100, pct))
  return (
    <div className="grid gap-1.5 rounded-lg border p-3">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {dot && <EngineDot engines={[dot]} className="size-2" />}
        {icon}
        <span className="flex-1">{label}</span>
        <span className="font-mono tabular-nums text-foreground">{value}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full rounded-full transition-all duration-500', tone(p))} style={{ width: `${p}%` }} />
      </div>
      {spark && <Spark data={spark} />}
    </div>
  )
}

function Spark({ data }: { data: number[] }) {
  const w = 100
  const h = 22
  const pts = data.map((v, i) => `${(i / (HISTORY - 1)) * w},${h - (Math.min(100, v) / 100) * h}`)
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-6 w-full text-primary/70" aria-hidden>
      {pts.length > 1 && <polyline points={pts.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />}
    </svg>
  )
}

export function ResourceMonitor({ compact = false }: { compact?: boolean }) {
  const t = useT().shell.monitor
  const { data: d, hist, error } = useSystemStats()
  if (error) return <p className="text-xs text-muted-foreground">{t.unavailable(String((error as Error).message))}</p>
  if (!d) return <p className="text-xs text-muted-foreground">{t.reading}</p>
  const g = d.gpus[0]
  const vram = g?.mem_used_mb != null && g.mem_total_mb ? (g.mem_used_mb / g.mem_total_mb) * 100 : 0
  const ram = (d.ram_used_gb / d.ram_total_gb) * 100
  const diskUsed = ((d.disk_total_gb - d.disk_free_gb) / d.disk_total_gb) * 100

  const meters = (
    <div className={cn('grid gap-2', compact ? 'grid-cols-2 @2xl/main:grid-cols-4' : 'grid-cols-2 @5xl/main:grid-cols-4')}>
      {g && <Meter icon={<Gauge className="size-3.5" />} label="GPU" dot={compact ? 'gpu' : undefined} pct={g.util ?? 0} value={`${g.util ?? 0}%`} spark={compact ? undefined : hist.gpu} />}
      {g && <Meter icon={<Zap className="size-3.5" />} label={t.nvenc} dot={compact ? 'nvenc' : undefined} pct={g.encoder ?? 0} value={`${g.encoder ?? 0}%`} spark={compact ? undefined : hist.nvenc} />}
      {g && <Meter icon={<MemoryStick className="size-3.5" />} label="VRAM" dot={compact ? 'gpu' : undefined} pct={vram} value={`${fmtNumber((g.mem_used_mb ?? 0) / 1024, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} / ${fmtNumber(Math.round((g.mem_total_mb ?? 0) / 1024))} GB`} />}
      <Meter icon={<Cpu className="size-3.5" />} label={t.cpu(d.cpu_count)} dot={compact ? 'cpu' : undefined} pct={d.cpu} value={`${Math.round(d.cpu)}%`} spark={compact ? undefined : hist.cpu} />
      {!compact && <Meter icon={<MemoryStick className="size-3.5" />} label="RAM" pct={ram} value={`${fmtNumber(d.ram_used_gb)} / ${fmtNumber(d.ram_total_gb)} GB`} />}
      {!compact && <Meter icon={<HardDrive className="size-3.5" />} label={t.disk} pct={diskUsed} value={t.free(fmtNumber(Math.round(d.disk_free_gb)))} />}
      {!compact && g && <Meter icon={<Thermometer className="size-3.5" />} label={t.gpuTemp} pct={g.temp_c ?? 0} value={g.temp_c != null ? `${Math.round(g.temp_c)}°C` : '–'} />}
      {!compact && g && <Meter icon={<Zap className="size-3.5" />} label={t.gpuPower} pct={((g.power_w ?? 0) / 360) * 100} value={g.power_w != null ? `${Math.round(g.power_w)} W` : '–'} />}
    </div>
  )
  if (compact) return meters
  return (
    <Card>
      <CardContent className="grid gap-2">
        {g && <p className="text-xs text-muted-foreground">{g.name} · {t.updates}</p>}
        {meters}
      </CardContent>
    </Card>
  )
}
