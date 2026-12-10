import { AnimatePresence, motion } from "framer-motion";
import { Check } from "lucide-react";
import type { StepState } from "@scoutable/shared/lib/game-setup";
import { springs } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * The step's mark: its number while it is to do (large, in ink when it is the next one, quiet while it waits),
 * a check once done (springs in: the small reward for a step finished), a "!" when it is broken.
 */
function StepMark({ n, state }: { n: number; state: StepState }) {
  return (
    <span className="relative flex size-8 shrink-0 items-center justify-center" data-step-state={state}>
      <AnimatePresence mode="popLayout" initial={false}>
        {state === "done" ? (
          <motion.span
            key="done"
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.6, opacity: 0, transition: springs.exit }}
            transition={springs.settle}
            className="flex size-6 items-center justify-center rounded-full bg-foreground text-background"
          >
            <Check className="size-3.5" strokeWidth={3} aria-label="Done" />
          </motion.span>
        ) : state === "error" ? (
          <motion.span
            key="error"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="flex size-6 items-center justify-center rounded-full bg-destructive text-[0.8125rem] font-bold text-white"
            aria-label="Needs fixing"
          >
            !
          </motion.span>
        ) : (
          <motion.span
            key="todo"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={cn("text-[1.625rem] leading-none font-semibold tracking-tight nums", state === "next" ? "text-foreground" : "text-muted-foreground/50")}
          >
            {n}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

/**
 * One of the steps that get a game ready (video, then sync), as a numbered checklist row: the mark, an optional
 * picture, the title and one meta line, the step's actions on the right, and below, what the step opens (the
 * sync workspace). Only the next step carries the main action; a done step folds to its result.
 */
export function SetupStep({
  n,
  state,
  title,
  meta,
  picture,
  actions,
  children,
  tone,
  ...rest
}: {
  n: number;
  state: StepState;
  title: React.ReactNode;
  meta?: React.ReactNode;
  picture?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  /** The title's colour when something is wrong. */
  tone?: "error" | "warning";
  ref?: React.Ref<HTMLElement>;
} & Omit<React.HTMLAttributes<HTMLElement>, "title">) {
  return (
    <section className="scroll-mt-4 border-t border-separator py-3.5" {...rest}>
      <div className="flex min-h-11 items-center gap-4">
        <StepMark n={n} state={state} />
        {picture}
        <div className="min-w-0 flex-1">
          <h3
            className={cn(
              "truncate text-[0.9375rem] font-semibold",
              state === "waiting" ? "text-muted-foreground" : tone === "error" ? "text-destructive" : "text-foreground",
            )}
          >
            {title}
          </h3>
          {meta && <div className="truncate text-subheadline text-muted-foreground nums">{meta}</div>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
