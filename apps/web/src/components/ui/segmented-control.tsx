"use client"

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
 * One choice out of a few, as separate pills: the chosen one is filled with
 * ink (the fill springs from pill to pill, one shared layout element), the
 * others sit on a quiet fill. No recessed track: each pill is its own target.
 * On touch screens the pills take a 32pt height.
 */
export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  className,
  size = "sm",
  "aria-label": ariaLabel,
}: {
  value: T
  onValueChange: (value: T) => void
  options: SegmentedOption<T>[]
  className?: string
  size?: "sm" | "md"
  "aria-label"?: string
}) {
  const id = React.useId()
  // Signed-out pages have no MotionConfig, so the fill checks the setting
  // itself: under reduced motion it moves without travelling.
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
      {options.map((o) => (
        <ToggleGroupPrimitive.Item
          key={o.value}
          value={o.value}
          title={o.title}
          className={cn(
            "relative flex shrink-0 items-center justify-center rounded-full bg-fill-1 font-medium whitespace-nowrap text-foreground outline-none transition-[background-color,color,transform] duration-150 hover:bg-fill-2 active:scale-[0.97] data-[state=on]:text-background data-[state=on]:hover:bg-fill-1 focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-1 focus-visible:ring-offset-background",
            size === "sm" ? "h-7 px-3 text-[13px]" : "h-8 px-3.5 text-sm",
            "pointer-coarse:h-8 pointer-coarse:px-3.5 pointer-coarse:text-[14px]"
          )}
        >
          {value === o.value && (
            <motion.span
              aria-hidden
              layoutId={`${id}-thumb`}
              transition={reduced ? { duration: 0 } : springs.snappy}
              // Set as a style so framer keeps the ends round while the fill stretches between pills.
              style={{ borderRadius: 999 }}
              className="absolute inset-0 bg-foreground"
            />
          )}
          <span className="relative z-10 flex items-center gap-1.5 [&_svg]:size-3.5">
            {o.icon}
            {o.label}
          </span>
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  )
}
