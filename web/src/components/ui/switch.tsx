"use client"

import * as React from "react"
import { cn } from "cn"
import { Switch as SwitchPrimitive } from "radix-ui"

function Switch({
  className,
  size = "default",
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: "sm" | "default"
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch inline-flex shrink-0 items-center rounded-full border-2 transition-colors duration-200 ease-emphasized outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40 data-[size=default]:h-8 data-[size=default]:w-[3.25rem] data-[size=sm]:h-6 data-[size=sm]:w-10 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=unchecked]:border-input data-[state=unchecked]:bg-muted",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block rounded-full ring-0 transition-[transform,width,height,background-color] duration-300 ease-spring group-data-[size=default]/switch:data-[state=checked]:size-6 group-data-[size=default]/switch:data-[state=unchecked]:size-4 group-data-[size=sm]/switch:data-[state=checked]:size-4 group-data-[size=sm]/switch:data-[state=unchecked]:size-3 group-data-[size=default]/switch:data-[state=checked]:translate-x-[1.375rem] group-data-[size=default]/switch:data-[state=unchecked]:translate-x-1.5 group-data-[size=sm]/switch:data-[state=checked]:translate-x-[1.125rem] group-data-[size=sm]/switch:data-[state=unchecked]:translate-x-1 data-[state=checked]:bg-primary-foreground data-[state=unchecked]:bg-input"
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
