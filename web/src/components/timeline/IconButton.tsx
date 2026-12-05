import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface Props {
  label: string // aria-label: what the button does
  tip: string // shown on hover / focus, with the key; for a disabled button, why it is off
  onClick?: () => void
  disabled?: boolean
  active?: boolean
  type?: 'button' | 'submit'
  children: ReactNode
}

/** An icon-only toolbar button with a tooltip. The tooltip sits on a wrapping span: a disabled
 * button gets no pointer events, but its tooltip still says why it is off. */
export function IconButton({ label, tip, onClick, disabled, active, type = 'button', children }: Props) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex" tabIndex={disabled ? 0 : undefined} aria-label={disabled ? `${label} (unavailable)` : undefined}>
          <Button type={type} size="icon-sm" variant={active ? 'secondary' : 'ghost'} aria-label={label} disabled={disabled} onClick={onClick} className="gap-0.5">
            {children}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  )
}
