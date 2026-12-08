"use client";

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, ChevronRight } from "lucide-react";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { pressable } from "@/lib/pressable";
import { cn } from "@/lib/utils";

/**
 * Profile's settings rows: on the page between hairlines (HairlineList), not
 * in a grey box, with the same edges as HairlineRow (16px on a phone, flush
 * beside the sidebar). Lighter than a content row: a 15px regular label at
 * the left, its value or control at the right. A line under the label only
 * where the row can't be understood without it.
 */
export const PROFILE_ROW =
  "flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left lg:px-1";

const PRESSABLE_ROW =
  "cursor-default outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection";

export function ProfileRow({
  label,
  description,
  value,
  leading,
  trailing,
  chevron,
  onClick,
  href,
  disabled,
  destructive,
  className,
  children,
}: {
  label?: React.ReactNode;
  description?: React.ReactNode;
  /** The row's value, right-aligned and quiet ("E-post … name@club.se"); one line, truncated when it runs out of room. */
  value?: React.ReactNode;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  chevron?: boolean;
  onClick?: () => void;
  /** An in-app link: the whole row navigates. */
  href?: string;
  disabled?: boolean;
  destructive?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  const body = children ?? (
    <>
      {leading && <span className="flex shrink-0 items-center text-muted-foreground [&_svg]:size-4">{leading}</span>}
      <span className={cn("flex min-w-0 flex-col", value != null ? "shrink-0" : "flex-1")}>
        <span className={cn("text-[15px] [overflow-wrap:anywhere]", destructive ? "text-destructive" : "text-foreground")}>{label}</span>
        {description && <span className="text-callout text-muted-foreground">{description}</span>}
      </span>
      {value != null && <span className="min-w-0 flex-1 truncate text-right text-[15px] text-muted-foreground">{value}</span>}
      {trailing && <span className="flex shrink-0 items-center gap-2 text-callout text-muted-foreground">{trailing}</span>}
      {chevron && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />}
    </>
  );
  if (href) {
    return (
      <Link href={href} className={cn(PROFILE_ROW, PRESSABLE_ROW, className)}>
        {body}
      </Link>
    );
  }
  if (onClick) {
    return (
      <div
        {...pressable(onClick, { disabled })}
        className={cn(
          PROFILE_ROW,
          PRESSABLE_ROW,
          "aria-disabled:opacity-50 aria-disabled:hover:bg-transparent",
          className,
        )}
      >
        {body}
      </div>
    );
  }
  return <div className={cn(PROFILE_ROW, className)}>{body}</div>;
}

/**
 * A quiet "How does it work?" under a group: closed by default, so the
 * explanation is there for whoever asks and out of the way for everyone else.
 * The text opens on a spring, from the line that asked for it.
 */
export function ProfileDisclosure({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const reduced = useReducedMotionSafe();
  const id = React.useId();
  return (
    <div className={cn("px-0.5 pt-2", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="-mx-1 flex cursor-default items-center gap-1 rounded-sm px-1 py-1 text-callout text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-2 focus-visible:ring-selection"
      >
        {label}
        <ChevronDown
          aria-hidden
          className={cn("size-3.5 transition-transform duration-200 ease-out", open && "rotate-180")}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            key="body"
            initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={springs.standard}
            className="overflow-hidden"
          >
            <p className="max-w-prose pt-1 pb-1 text-callout text-muted-foreground">{children}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** A quiet text link inside a row or sentence: ink, underlined on hover, no button chrome. */
export const QUIET_LINK =
  "cursor-default rounded-sm font-medium text-foreground underline decoration-foreground/25 underline-offset-[3px] outline-none transition-colors duration-100 hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-selection disabled:opacity-50";
