"use client"

import { useEffect, useRef } from "react"
import { animate, useInView } from "framer-motion"

import { cn } from "@/lib/utils"
import { useReducedMotionSafe } from "@/lib/motion"

/**
 * A figure in the display face (condensed Archivo, tabular), counting up once
 * when it first comes into view; at rest under reduced motion. `format` turns
 * the value into text (decimals, locale).
 */
export function DisplayNumber({
  value,
  format = (v) => String(Math.round(v)),
  className,
}: {
  value: number
  format?: (v: number) => string
  className?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true })
  const reduced = useReducedMotionSafe()
  useEffect(() => {
    const el = ref.current
    if (!el || !inView || reduced) return
    const controls = animate(0, value, {
      duration: 0.9,
      ease: [0.2, 0.8, 0.2, 1],
      onUpdate: (v) => {
        el.textContent = format(v)
      },
    })
    return () => controls.stop()
  }, [inView, reduced, value, format])
  return (
    <span
      ref={ref}
      className={cn("font-[family-name:var(--font-display)] leading-[0.9] font-extrabold tracking-[-0.01em] tabular-nums [font-stretch:62%]", className)}
    >
      {format(value)}
    </span>
  )
}
