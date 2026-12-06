// A one-line row of tabs or chips that scrolls sideways instead of wrapping, with left/right
// arrows when there is more to see, and the active item (data-active) kept in view.
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export function ScrollRow({
  children,
  className,
  innerClassName,
  active,
}: {
  children: ReactNode
  className?: string
  innerClassName?: string
  /** whatever identifies the active item; when it changes, that item is scrolled into view */
  active?: string
}) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const update = useCallback(() => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft > 2
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }))
  }, [])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    Array.from(el.children).forEach((c) => ro.observe(c))
    el.addEventListener('scroll', update, { passive: true })
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', update)
    }
  }, [update, children])

  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[data-active="true"]')
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [active])

  const by = (dir: 1 | -1) => {
    const el = ref.current
    if (el) el.scrollBy({ left: dir * Math.max(120, el.clientWidth * 0.7), behavior: 'smooth' })
  }

  return (
    <div className={cn('relative min-w-0', className)}>
      <div ref={ref} className={cn('no-scrollbar flex gap-1 overflow-x-auto scroll-smooth', innerClassName)}>
        {children}
      </div>
      {edges.left && (
        <button
          type="button"
          onClick={() => by(-1)}
          aria-label={t.newJob.scrollLeft}
          className="absolute inset-y-0 left-0 flex w-9 items-center justify-start bg-gradient-to-r from-background via-background/90 to-transparent pl-0.5 text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-5" />
        </button>
      )}
      {edges.right && (
        <button
          type="button"
          onClick={() => by(1)}
          aria-label={t.newJob.scrollRight}
          className="absolute inset-y-0 right-0 flex w-9 items-center justify-end bg-gradient-to-l from-background via-background/90 to-transparent pr-0.5 text-muted-foreground hover:text-foreground"
        >
          <ChevronRight className="size-5" />
        </button>
      )}
    </div>
  )
}
