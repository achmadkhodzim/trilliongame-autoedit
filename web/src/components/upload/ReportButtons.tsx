import { Check } from 'lucide-react'
import { PLATFORM_NAMES } from '@/components/upload/ReportPanel'
import { Button } from '@/components/ui/button'
import type { Platform, UploadVideo } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** Report buttons say the state themselves: a bold outline to act on, a solid fill once posted. */
const TO_REPORT: Record<Platform, string> = {
  shopee: 'border-2 border-shopee bg-transparent text-shopee hover:bg-shopee/10 hover:text-shopee dark:border-shopee dark:bg-transparent dark:hover:bg-shopee/10',
  tiktok: 'border-2 border-tiktok bg-transparent text-tiktok hover:bg-tiktok/10 hover:text-tiktok dark:border-tiktok dark:bg-transparent dark:hover:bg-tiktok/10',
}
const REPORTED: Record<Platform, string> = {
  shopee: 'bg-shopee font-bold text-on-shopee hover:bg-shopee/90',
  tiktok: 'bg-tiktok text-on-tiktok hover:bg-tiktok/90',
}
/** Chunky, pressable: 44px to tap on a phone, 40px on the PC. */
export const TAP = 'h-11 rounded-full font-semibold transition-[border-radius,background-color] duration-300 ease-spring active:rounded-[0.75rem] md:h-10'
export const PLATFORMS: Platform[] = ['shopee', 'tiktok']

/** Report (not posted yet: a bold outline) or Edit (posted: solid in the platform's colour, ticked). */
export function ReportButtons({ v, lit, onReport }: { v: Pick<UploadVideo, 'posts'>; lit: Platform | null; onReport: (p: Platform) => void }) {
  const t = useT()
  return PLATFORMS.map((p) =>
    v.posts[p] || lit === p ? (
      <Button key={p} size="sm" className={cn(TAP, REPORTED[p])} onClick={() => onReport(p)} title={t.upload.editReportOf(PLATFORM_NAMES[p])}>
        <Check strokeWidth={3} /> {PLATFORM_NAMES[p]}
      </Button>
    ) : (
      <Button key={p} size="sm" variant="outline" className={cn(TAP, TO_REPORT[p])} onClick={() => onReport(p)} title={t.upload.reportOn(PLATFORM_NAMES[p])}>
        {PLATFORM_NAMES[p]}
      </Button>
    ),
  )
}
