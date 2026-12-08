"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { Check, Eye, EyeOff } from "lucide-react";
import { Wordmark } from "@/components/logo";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * The signed-out screens and Join a club: one column on the page itself, the
 * wordmark at the top, a headline that says what you get, and the form. No
 * card: the page is the surface. Left-aligned like a statement, not centred
 * like a template. Safe-area padding keeps it clear of the notch and the
 * home indicator; it enters once.
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  const reduced = useReducedMotionSafe();
  return (
    <div className="flex min-h-dvh flex-col bg-background px-5 pt-[calc(1.25rem+var(--safe-top))] pb-[calc(2rem+var(--safe-bottom))]">
      <div className="mx-auto flex w-full max-w-[400px] flex-1 flex-col">
        <a href="https://scoutable.se" aria-label="Scoutable" className="self-start py-2">
          <Wordmark className="h-[22px] w-auto" />
        </a>
        <motion.div
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={springs.gentle}
          className="flex flex-1 flex-col justify-center py-8"
        >
          {children}
        </motion.div>
      </div>
    </div>
  );
}

/** The screen's headline in the display face, with one line on what you get. */
export function AuthHeading({ title, description }: { title: string; description?: React.ReactNode }) {
  return (
    <div className="mb-7">
      <h1 className="font-[family-name:var(--font-display)] text-[clamp(36px,10vw,46px)] leading-[0.94] font-extrabold tracking-[-0.01em] text-foreground [font-stretch:72%]">
        {title}
      </h1>
      {description && <p className="mt-3 text-body text-muted-foreground">{description}</p>}
    </div>
  );
}

/** Fields stacked in one rounded box with hairlines between them, as iOS forms are. */
export function FieldGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("divide-y divide-separator overflow-hidden rounded-[14px] bg-fill-1 ring-1 ring-separator", className)}
      {...props}
    />
  );
}

/** A borderless field for a FieldGroup; the focus ring sits inside the box. 16 px text so iOS never zooms. */
export function GroupField({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "block h-12 w-full min-w-0 bg-transparent px-4 text-[16px] text-foreground outline-none placeholder:text-muted-foreground",
        "selection:bg-selection selection:text-selection-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection",
        "aria-invalid:ring-2 aria-invalid:ring-inset aria-invalid:ring-destructive/50",
        className,
      )}
      {...props}
    />
  );
}

/** A password field with a show/hide toggle, in place of a second "confirm" field. */
export function PasswordField({
  showLabel,
  hideLabel,
  ...props
}: React.ComponentProps<"input"> & { showLabel: string; hideLabel: string }) {
  const [shown, setShown] = React.useState(false);
  return (
    <div className="relative">
      <GroupField {...props} type={shown ? "text" : "password"} className="pr-12" />
      <button
        type="button"
        onClick={() => setShown((s) => !s)}
        aria-label={shown ? hideLabel : showLabel}
        aria-pressed={shown}
        className="absolute top-1/2 right-1.5 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-2 focus-visible:ring-selection"
      >
        {shown ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
      </button>
    </div>
  );
}

/** Two large, tappable choices (who you are), the chosen one filled neutral with a check. */
export function ChoiceTiles<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T | null;
  onChange: (v: T) => void;
  options: { value: T; title: string; hint: string }[];
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-2.5">
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "relative flex min-h-[92px] flex-col items-start justify-between rounded-[14px] px-4 py-3.5 text-left outline-none ring-1 transition-[background-color,box-shadow,transform] duration-150 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-selection",
              on ? "bg-fill-2 ring-foreground/70" : "bg-transparent ring-separator hover:bg-fill-1",
            )}
          >
            <span className="pr-6 text-[16px] leading-tight font-semibold text-foreground">{o.title}</span>
            <span className="text-callout leading-snug text-muted-foreground">{o.hint}</span>
            <span
              aria-hidden
              className={cn(
                "absolute top-3 right-3 flex size-5 items-center justify-center rounded-full transition-[opacity,transform] duration-150",
                on ? "scale-100 bg-foreground text-background opacity-100" : "scale-75 opacity-0",
              )}
            >
              <Check className="size-3 stroke-[3]" />
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** An inline error under a form: announced, never a box. */
export function AuthError({ message }: { message: string | null }) {
  return (
    <p role="alert" aria-live="polite" className={cn("px-1 text-callout text-destructive", !message && "sr-only")}>
      {message}
    </p>
  );
}

export function AuthDivider({ label = "or" }: { label?: string }) {
  return (
    <div className="my-6 flex items-center gap-3 text-subheadline text-muted-foreground" aria-hidden>
      <span className="h-px flex-1 bg-separator" />
      {label}
      <span className="h-px flex-1 bg-separator" />
    </div>
  );
}

/** The line under a form that leads to the other screen ("Already have an account? Sign in"). */
export function AuthSwitch({ question, href, action }: { question: string; href: string; action: string }) {
  return (
    <p className="mt-7 text-callout text-muted-foreground">
      {question && <>{question} </>}
      <a href={href} className="font-semibold text-foreground underline-offset-4 hover:underline">
        {action}
      </a>
    </p>
  );
}
