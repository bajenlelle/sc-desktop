"use client"

import * as React from "react"
import { motion } from "framer-motion"
import { ChevronLeft } from "lucide-react"

import { cn } from "@/lib/utils"
import { springs, useReducedMotionSafe } from "@/lib/motion"

/**
 * One step of a focused flow (first run, joining a club, moving to a club):
 * the whole screen for one question. Progress dots and a back button at the
 * top, a large title, the content, and the one action pinned at the bottom
 * above the home indicator. Enters once; under reduced motion it just
 * appears. Use it as the page, not inside a card.
 */
export function FocusedStep({
  step,
  steps,
  onBack,
  backLabel,
  eyebrow,
  title,
  subtitle,
  action,
  secondary,
  children,
  className,
  overlay = false,
}: {
  /** 1-based; with `steps`, draws the progress dots. */
  step?: number
  steps?: number
  onBack?: () => void
  backLabel?: string
  eyebrow?: React.ReactNode
  title: React.ReactNode
  subtitle?: React.ReactNode
  /** The one primary action (a `Button size="xl"`), pinned at the bottom. */
  action?: React.ReactNode
  /** Quiet text actions under it ("Skip for now"). */
  secondary?: React.ReactNode
  children?: React.ReactNode
  className?: string
  /** Covers the app (the first run over the shell) instead of filling the content column. */
  overlay?: boolean
}) {
  const reduced = useReducedMotionSafe()
  return (
    <motion.div
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
      transition={springs.gentle}
      className={cn(
        "flex flex-col bg-background",
        overlay ? "fixed inset-0 z-50 overflow-y-auto" : "min-h-[calc(100dvh-var(--tab-bar-height,0px))]",
        className,
      )}
    >
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col px-5 pt-[calc(var(--safe-top)+0.75rem)] pb-[calc(var(--safe-bottom)+1rem)]">
        <div className="flex h-10 items-center justify-between">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              aria-label={backLabel}
              className="-ml-2 flex size-10 items-center justify-center rounded-full text-foreground outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-selection"
            >
              <ChevronLeft className="size-6" />
            </button>
          ) : (
            <span className="size-10" aria-hidden />
          )}
          {steps && steps > 1 && step ? (
            <div className="flex items-center gap-1.5" aria-hidden>
              {Array.from({ length: steps }, (_, i) => (
                <span
                  key={i}
                  className={cn(
                    "h-1.5 rounded-full transition-all duration-300",
                    i + 1 === step ? "w-6 bg-foreground" : i + 1 < step ? "w-1.5 bg-foreground/60" : "w-1.5 bg-fill-4",
                  )}
                />
              ))}
            </div>
          ) : null}
          <span className="size-10" aria-hidden />
        </div>

        <div className="pt-6 pb-6">
          {eyebrow && <p className="pb-2 text-subheadline font-semibold text-muted-foreground">{eyebrow}</p>}
          <h1 className="font-[family-name:var(--font-display)] text-[clamp(34px,9vw,44px)] leading-[0.95] font-extrabold tracking-[-0.01em] text-foreground [font-stretch:75%]">
            {title}
          </h1>
          {subtitle && <p className="mt-3 text-body text-muted-foreground">{subtitle}</p>}
        </div>

        <div className="flex-1">{children}</div>

        {(action || secondary) && (
          <div className="sticky bottom-0 -mx-5 mt-6 flex flex-col items-center gap-1 bg-background px-5 pt-3 pb-[calc(var(--safe-bottom)+0.25rem)] before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:bg-gradient-to-t before:from-background before:to-background/0">
            {action}
            {secondary}
          </div>
        )}
      </div>
    </motion.div>
  )
}

/** A quiet text action under a focused step's primary button. */
export function StepTextAction({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-11 rounded-full px-4 text-[15px] font-medium text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-selection"
    >
      {children}
    </button>
  )
}
