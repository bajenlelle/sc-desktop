"use client"

import * as React from "react"
import { motion } from "framer-motion"

import { cn } from "@/lib/utils"
import { springs, useReducedMotionSafe } from "@/lib/motion"

/**
 * One step of a focused flow (first run, joining a club, moving to a club):
 * the whole screen for one question, after Airbnb's hosting flow. A thin
 * segmented progress line at the top, a large title, the content, and a
 * bottom bar above the home indicator: "Back" as a text button on the left,
 * the one ink action on the right (full width when there's no way back).
 * Enters once; under reduced motion it just appears. Use it as the page,
 * not inside a card.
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
  above,
  children,
  className,
  overlay = false,
}: {
  /** 1-based; with `steps` above 1, draws the progress line. */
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
  /** Shown in the bottom bar above the action (the chosen team). */
  above?: React.ReactNode
  children?: React.ReactNode
  className?: string
  /** Covers the app (the first run over the shell) instead of filling the content column. */
  overlay?: boolean
}) {
  const reduced = useReducedMotionSafe()
  const showProgress = !!steps && steps > 1 && !!step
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
        {showProgress ? (
          <div
            className="flex h-6 items-center gap-1"
            role="progressbar"
            aria-valuemin={1}
            aria-valuemax={steps}
            aria-valuenow={step}
          >
            {Array.from({ length: steps! }, (_, i) => (
              <span key={i} className="h-[3px] flex-1 overflow-hidden rounded-full bg-fill-3">
                <motion.span
                  className="block h-full origin-left rounded-full bg-foreground"
                  initial={false}
                  animate={{ scaleX: i + 1 <= step! ? 1 : 0 }}
                  transition={reduced ? { duration: 0 } : springs.gentle}
                />
              </span>
            ))}
          </div>
        ) : (
          <span className="h-6" aria-hidden />
        )}

        <div className="pt-7 pb-6">
          {eyebrow && <p className="pb-2 text-subheadline font-semibold text-muted-foreground">{eyebrow}</p>}
          <h1 className="type-title text-[clamp(28px,7.6vw,34px)] text-foreground">{title}</h1>
          {subtitle && <p className="mt-2.5 text-body text-muted-foreground">{subtitle}</p>}
        </div>

        <div className="flex-1">{children}</div>

        {(action || secondary || onBack) && (
          <div className="sticky bottom-0 -mx-5 mt-6 border-t border-separator bg-background px-5 pt-3 pb-[calc(var(--safe-bottom)+0.25rem)]">
            {above && <div className="pb-3">{above}</div>}
            <div className="flex items-center gap-4">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="-ml-1 h-11 shrink-0 rounded-md px-1 text-[16px] font-semibold text-foreground underline decoration-1 underline-offset-4 outline-none transition-opacity duration-100 active:opacity-60 focus-visible:ring-2 focus-visible:ring-selection"
                >
                  {backLabel}
                </button>
              )}
              {action && <div className={cn(onBack ? "ml-auto w-[58%] max-w-[16rem]" : "w-full")}>{action}</div>}
            </div>
            {secondary && <div className="flex flex-col items-center pt-1">{secondary}</div>}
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
