"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { Wordmark } from "@/components/logo";
import { cn } from "@/lib/utils";

/**
 * The signed-out screens and Join a club: one column on the page itself, the
 * wordmark at the top, a headline that says what you get, and the form. No
 * card: the page is the surface. Left-aligned like a statement, not centred
 * like a template. Safe-area padding keeps it clear of the notch and the
 * home indicator.
 *
 * It enters once, in CSS (globals.css .auth-enter), so the form is on screen
 * as soon as the HTML is: a JS entrance rendered it at opacity 0 until the
 * bundle had loaded, which on a phone in Instagram's browser is seconds of a
 * blank page. The (auth) pages pass `enter={false}`: their template fades
 * each page in instead, and the frame stays put between them.
 */
export function AuthShell({ children, enter = true }: { children: React.ReactNode; enter?: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background px-5 pt-[calc(1.25rem+var(--safe-top))] pb-[calc(2rem+var(--safe-bottom))]">
      <div className="mx-auto flex w-full max-w-[400px] flex-1 flex-col">
        <a href="https://scoutable.se" aria-label="Scoutable" className="self-start py-2">
          <Wordmark className="h-[22px] w-auto" />
        </a>
        <div className={cn("flex flex-1 flex-col justify-center py-8", enter && "auth-enter")}>{children}</div>
      </div>
    </div>
  );
}

/** The screen's headline, with one line on what you get. */
export function AuthHeading({ title, description }: { title: string; description?: React.ReactNode }) {
  return (
    <div className="mb-7">
      <h1 className="type-title text-[clamp(30px,8.4vw,36px)] text-foreground">{title}</h1>
      {description && <p className="mt-2.5 text-body text-muted-foreground">{description}</p>}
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

/**
 * Two large, tappable choices (who you are), after Airbnb's hosting flow: a
 * picture of what you get above the title, the chosen one outlined in ink
 * (2 px, no fill) rather than tinted.
 */
export function ChoiceTiles<T extends string>({
  id,
  label,
  value,
  invalid = false,
  onChange,
  options,
}: {
  id?: string;
  label: string;
  value: T | null;
  /** Nothing chosen when it had to be: the tiles take the error's colour until one is. */
  invalid?: boolean;
  onChange: (v: T) => void;
  options: { value: T; title: string; hint: string; picture?: React.ReactNode }[];
}) {
  return (
    <div id={id} role="radiogroup" aria-label={label} aria-invalid={invalid || undefined} className="grid scroll-mt-6 grid-cols-2 gap-3">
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
              "relative flex flex-col items-start overflow-hidden rounded-[14px] text-left outline-none transition-[box-shadow,transform] duration-150 active:scale-[0.98] focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              on
                ? "shadow-[inset_0_0_0_2px_var(--foreground)]"
                : invalid
                  ? "shadow-[inset_0_0_0_1.5px_var(--destructive)] hover:shadow-[inset_0_0_0_1.5px_var(--foreground)]"
                  : "shadow-[inset_0_0_0_1px_var(--separator-strong)] hover:shadow-[inset_0_0_0_1px_var(--foreground)]",
            )}
          >
            {o.picture && (
              <span aria-hidden className="pointer-events-none flex h-[92px] w-full items-end overflow-hidden px-3.5 pt-3.5">
                {o.picture}
              </span>
            )}
            <span className={cn("flex w-full flex-col gap-0.5 px-3.5 pb-3.5", o.picture ? "pt-3" : "min-h-[92px] justify-between pt-3.5")}>
              <span className="text-[16px] leading-tight font-semibold text-foreground">{o.title}</span>
              <span className="text-callout leading-snug text-muted-foreground">{o.hint}</span>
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
