"use client"

import * as React from "react"
import { ChevronRight } from "lucide-react"

import { cn } from "@/lib/utils"
import { pressable } from "@/lib/pressable"

/**
 * Content rows on the page itself: hairlines between them, no card around
 * them. For lists that are the content (playlists, games, members, teams);
 * settings keep GroupedList, as iOS does. `bleed` runs the hairlines to the
 * page edges on phones.
 */
export function HairlineList({ className, bleed = true, ...props }: React.ComponentProps<"div"> & { bleed?: boolean }) {
  return (
    <div
      data-slot="hairline-list"
      className={cn("divide-y divide-separator border-y border-separator", bleed && "-mx-4 lg:mx-0", className)}
      {...props}
    />
  )
}

export interface HairlineRowProps {
  /** The picture that leads the row: a crest, a poster, a photo, an avatar. */
  leading?: React.ReactNode
  title: React.ReactNode
  /** One quiet line under the title. */
  subtitle?: React.ReactNode
  /** What sits at the right edge: a number, a time, a status, a button. */
  trailing?: React.ReactNode
  chevron?: boolean
  onClick?: () => void
  href?: string
  selected?: boolean
  className?: string
}

export function HairlineRow({ leading, title, subtitle, trailing, chevron, onClick, href, selected, className }: HairlineRowProps) {
  const body = (
    <>
      {leading && <span className="flex shrink-0 items-center">{leading}</span>}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[15px] font-semibold text-foreground">{title}</span>
        {subtitle && <span className="truncate text-callout text-muted-foreground">{subtitle}</span>}
      </span>
      {trailing && <span className="flex shrink-0 items-center gap-2 text-callout text-muted-foreground">{trailing}</span>}
      {chevron && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />}
    </>
  )
  const classes = cn(
    "flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left lg:px-1",
    (onClick || href) &&
      "cursor-default outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection",
    selected && "bg-fill-2 hover:bg-fill-2",
    className,
  )
  if (href) {
    return (
      <a href={href} className={classes}>
        {body}
      </a>
    )
  }
  if (onClick) {
    return (
      <div {...pressable(onClick)} className={classes}>
        {body}
      </div>
    )
  }
  return <div className={classes}>{body}</div>
}

/** A section's quiet label above a hairline list, with an optional figure or action at the right. */
export function SectionLabel({ title, trailing, className }: { title: React.ReactNode; trailing?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-baseline justify-between px-0.5 pb-3", className)}>
      <h2 className="text-subheadline font-semibold text-muted-foreground">{title}</h2>
      {trailing && <span className="text-callout text-muted-foreground">{trailing}</span>}
    </div>
  )
}
