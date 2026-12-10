import { useId, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronRight } from "lucide-react";
import { springs } from "@/lib/motion";
import { cn } from "@/lib/utils";

/** Which sections were left open, for the app session: a section comes back as it was left, on any game. */
const leftOpen = new Map<string, boolean>();

/**
 * A section that folds: one row with its name and a summary on the right (what's inside, at a glance), and
 * the content below it once opened. For what is set once and seldom changed (the game's title and colours,
 * the rosters), so it doesn't stand between the coach and the steps above.
 */
export function Disclosure({
  title,
  summary,
  defaultOpen = false,
  children,
  ...rest
}: {
  /** Also the key its open state is remembered by. */
  title: string;
  summary?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLElement>, "title">) {
  const [open, setOpenState] = useState(() => leftOpen.get(title) ?? defaultOpen);
  const setOpen = (next: (o: boolean) => boolean) =>
    setOpenState((o) => {
      const v = next(o);
      leftOpen.set(title, v);
      return v;
    });
  const id = useId();
  return (
    <section className="border-t border-separator" {...rest}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="-mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 text-left outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection"
      >
        <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-spring motion-reduce:transition-none", open && "rotate-90")} />
        <span className="text-[0.9375rem] font-semibold text-foreground">{title}</span>
        {summary && <span className="ml-auto flex min-w-0 items-center gap-2 truncate text-subheadline text-muted-foreground nums">{summary}</span>}
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            key="content"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0, transition: springs.exit }}
            transition={springs.standard}
            className="overflow-hidden"
          >
            <div className="pt-1 pb-4">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
