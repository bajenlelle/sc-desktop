import * as React from "react"
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui"
import { motion } from "framer-motion"

import { cn } from "@/lib/utils"
import { springs, useReducedMotionSafe } from "@/lib/motion"

export interface SegmentedOption<T extends string> {
  value: T
  label: React.ReactNode
  icon?: React.ReactNode
  title?: string
}

/**
 * One choice out of a few, as separate pills (the web's control): the chosen
 * one is filled with ink, and the fill springs from pill to pill (one shared
 * layout element); the others sit on a quiet fill. No recessed track: each
 * pill is its own target. Under reduced motion every pill keeps its own fill
 * and the choice cross-fades, nothing travels. `data-segment-fill` marks the
 * chosen fill for the headless specs.
 */
export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  className,
  size = "sm",
  layoutId,
  "aria-label": ariaLabel,
}: {
  value: T
  onValueChange: (value: T) => void
  options: SegmentedOption<T>[]
  className?: string
  size?: "sm" | "md"
  /**
   * Names the fill for good, for a control that is drawn anew with each choice (one toolbar per view, as on the
   * game page): the new control's fill then springs from where the last one's was, instead of appearing in place.
   */
  layoutId?: string
  "aria-label"?: string
}) {
  const ownId = React.useId()
  const thumbId = layoutId ?? `${ownId}-thumb`
  const reduced = useReducedMotionSafe()
  return (
    <ToggleGroupPrimitive.Root
      type="single"
      value={value}
      onValueChange={(next) => {
        if (next) onValueChange(next as T)
      }}
      aria-label={ariaLabel}
      className={cn("inline-flex shrink-0 items-center gap-1.5", className)}
    >
      {options.map((o) => {
        const on = value === o.value
        return (
          <ToggleGroupPrimitive.Item
            key={o.value}
            value={o.value}
            title={o.title}
            className={cn(
              "relative flex shrink-0 items-center justify-center rounded-full bg-fill-1 font-medium whitespace-nowrap text-foreground outline-none transition-[background-color,color,transform] duration-150 hover:bg-fill-2 active:scale-[0.97] data-[state=on]:text-background data-[state=on]:hover:bg-fill-1 focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-1 focus-visible:ring-offset-background",
              size === "sm" ? "h-6 px-2.5 text-xs" : "h-7 px-3 text-sm"
            )}
          >
            {reduced ? (
              <motion.span
                aria-hidden
                data-segment-fill={on ? "" : undefined}
                initial={false}
                animate={{ opacity: on ? 1 : 0 }}
                transition={{ duration: 0.15, ease: "easeOut" }}
                className="absolute inset-0 rounded-full bg-foreground"
              />
            ) : (
              on && (
                <motion.span
                  aria-hidden
                  data-segment-fill=""
                  layoutId={thumbId}
                  transition={springs.snappy}
                  // Set as a style so framer keeps the ends round while the fill stretches between pills.
                  style={{ borderRadius: 999 }}
                  className="absolute inset-0 bg-foreground"
                />
              )
            )}
            <span className="relative z-10 flex min-w-0 items-center gap-1.5 [&_svg]:size-3.5">
              {o.icon}
              {o.label}
            </span>
          </ToggleGroupPrimitive.Item>
        )
      })}
    </ToggleGroupPrimitive.Root>
  )
}
