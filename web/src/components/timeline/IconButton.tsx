import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

interface Props {
  label: string // aria-label: what the button does
  tip: string // shown on hover / focus, with the key
  offTip?: string // shown instead while the button is off: why it is off
  onClick?: () => void
  disabled?: boolean
  active?: boolean
  type?: 'button' | 'submit'
  children: ReactNode
}

/** An icon-only toolbar button with a tooltip. "Off" uses aria-disabled rather than the disabled
 * attribute: the button keeps hover and focus, so its tooltip can say why it is off, screen readers
 * get one control (described by the tooltip), and focus is not lost when it turns off. */
export function IconButton({ label, tip, offTip, onClick, disabled, active, type = 'button', children }: Props) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type={type}
          size="icon-sm"
          variant={active ? 'secondary' : 'ghost'}
          aria-label={label}
          aria-disabled={disabled || undefined}
          onClick={(e) => {
            if (disabled) {
              e.preventDefault() // also keeps an off submit button from submitting
              return
            }
            onClick?.()
          }}
          className={cn('gap-0.5', disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent hover:text-current dark:hover:bg-transparent')}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{disabled && offTip ? offTip : tip}</TooltipContent>
    </Tooltip>
  )
}
