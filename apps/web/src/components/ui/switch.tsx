"use client"

import * as React from "react"
import { Switch as SwitchPrimitive } from "radix-ui"
import { motion } from "framer-motion"

import { cn } from "@/lib/utils"
import { springs, useReducedMotionSafe } from "@/lib/motion"

/**
 * A toggle: on, the track fills with ink and the thumb takes the page's
 * colour; off, a quiet track with a white thumb. The thumb springs across.
 * iOS's 51×31 on touch screens, the compact macOS size for a mouse.
 */
function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  const reduced = useReducedMotionSafe()
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer inline-flex h-5 w-[34px] shrink-0 cursor-default items-center rounded-full bg-fill-4 p-0.5 outline-none transition-colors duration-200 data-[state=checked]:justify-end data-[state=checked]:bg-foreground focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:opacity-50",
        "pointer-coarse:h-[31px] pointer-coarse:w-[51px]",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb asChild>
        <motion.span
          layout
          transition={reduced ? { duration: 0 } : springs.snappy}
          className="block size-4 rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.3)] transition-colors duration-200 data-[state=checked]:bg-background data-[state=checked]:shadow-none pointer-coarse:size-[27px] pointer-coarse:shadow-[0_2px_6px_rgb(0_0_0/0.18),0_0_0_0.5px_rgb(0_0_0/0.04)] pointer-coarse:data-[state=checked]:shadow-none"
        />
      </SwitchPrimitive.Thumb>
    </SwitchPrimitive.Root>
  )
}

export { Switch }
