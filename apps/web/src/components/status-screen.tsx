"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { Wordmark } from "@/components/logo";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * A whole-view state: something is missing, blocked or broken, and here is
 * what to do about it. Built like the signed-out screens (auth-frame.tsx): the
 * wordmark at the top, a large title in the display face, one sentence, and
 * one action first with an optional quiet second. Left-aligned like a
 * statement, and it enters once.
 *
 * On its own page (not found, errors, the public links) the wordmark leads.
 * Inside the app's shell a caller may pass an `icon` instead: it is drawn as a
 * plain glyph above the title, and the wordmark steps aside (the sidebar
 * already says where you are) unless `brand` asks for it.
 */
export function StatusScreen({
  icon,
  title,
  body,
  actions,
  children,
  brand,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  body?: React.ReactNode;
  /** The way forward: the primary action first (size "xl" fills the column), then an optional quiet one. */
  actions?: React.ReactNode;
  /** Extra content between the text and the actions, e.g. a list of devices. */
  children?: React.ReactNode;
  /** The wordmark at the top. Defaults to on when there is no icon. */
  brand?: boolean;
  className?: string;
}) {
  const reduced = useReducedMotionSafe();
  const showBrand = brand ?? !icon;
  return (
    <div
      className={cn(
        "flex h-full min-h-[24rem] w-full flex-col bg-background px-5",
        showBrand ? "pt-[calc(1.25rem+var(--safe-top))] pb-[calc(2rem+var(--safe-bottom))]" : "py-10",
        className,
      )}
    >
      <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col">
        {showBrand && (
          <a href="https://scoutable.se" aria-label="Scoutable" className="self-start py-2">
            <Wordmark className="h-[22px] w-auto" />
          </a>
        )}
        <motion.div
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={springs.gentle}
          className="flex flex-1 flex-col justify-center py-8"
        >
          {icon && (
            <span aria-hidden className="mb-5 text-muted-foreground [&_svg]:size-7 [&_svg]:stroke-[1.75]">
              {icon}
            </span>
          )}
          <h1 className="font-[family-name:var(--font-display)] text-[clamp(40px,11vw,56px)] leading-[0.92] font-extrabold tracking-[-0.01em] text-foreground [font-stretch:70%] [text-wrap:balance]">
            {title}
          </h1>
          {body && <div className="mt-3 text-body text-muted-foreground [text-wrap:pretty]">{body}</div>}
          {children && <div className="mt-6 w-full">{children}</div>}
          {actions && <div className="mt-8 flex flex-wrap items-center gap-2">{actions}</div>}
        </motion.div>
      </div>
    </div>
  );
}
