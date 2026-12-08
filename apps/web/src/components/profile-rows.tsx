"use client";

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { pressable } from "@/lib/pressable";
import { cn } from "@/lib/utils";

/**
 * Profile's settings rows: on the page between hairlines (HairlineList), not
 * in a grey box, with the same edges as HairlineRow (16px on a phone, flush
 * beside the sidebar). Lighter than a content row: a 15px regular label, a
 * quiet line under it, the control at the right.
 */
export const PROFILE_ROW =
  "flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left lg:px-1";

export function ProfileRow({
  label,
  description,
  leading,
  trailing,
  chevron,
  onClick,
  disabled,
  destructive,
  className,
  children,
}: {
  label?: React.ReactNode;
  description?: React.ReactNode;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  chevron?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  destructive?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  const body = children ?? (
    <>
      {leading && <span className="flex shrink-0 items-center text-muted-foreground [&_svg]:size-4">{leading}</span>}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("text-[15px] [overflow-wrap:anywhere]", destructive ? "text-destructive" : "text-foreground")}>{label}</span>
        {description && <span className="text-callout text-muted-foreground">{description}</span>}
      </span>
      {trailing && <span className="flex shrink-0 items-center gap-2 text-callout text-muted-foreground">{trailing}</span>}
      {chevron && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />}
    </>
  );
  if (onClick) {
    return (
      <div
        {...pressable(onClick, { disabled })}
        className={cn(
          PROFILE_ROW,
          "cursor-default outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection aria-disabled:opacity-50 aria-disabled:hover:bg-transparent",
          className,
        )}
      >
        {body}
      </div>
    );
  }
  return <div className={cn(PROFILE_ROW, className)}>{body}</div>;
}

/** A quiet text link inside a row or sentence: ink, underlined on hover, no button chrome. */
export const QUIET_LINK =
  "cursor-default rounded-sm font-medium text-foreground underline decoration-foreground/25 underline-offset-[3px] outline-none transition-colors duration-100 hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-selection disabled:opacity-50";
