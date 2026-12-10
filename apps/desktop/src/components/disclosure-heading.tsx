import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A group's heading over its rows: plain text on the page, the count muted (the web's game log, not a card).
 * A click folds the group away and back; Option-click folds or opens every group, as Finder's disclosure
 * does. The Games page's months and the Reports page's groups.
 */
export function DisclosureHeading({
  id,
  controls,
  label,
  count,
  open,
  onToggle,
}: {
  id: string;
  /** The id of the rows it folds. */
  controls: string;
  label: string;
  count: number;
  open: boolean;
  onToggle: (all: boolean) => void;
}) {
  return (
    <h2 id={id} className="pb-1.5 text-callout font-semibold text-foreground">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={controls}
        onClick={(e) => onToggle(e.altKey)}
        className="group/month -mx-1 flex items-baseline gap-2 rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-selection"
      >
        {label}
        <span className="font-normal text-muted-foreground nums">{count}</span>
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3.5 self-center text-muted-foreground/60 transition-transform duration-150 ease-out group-hover/month:text-muted-foreground motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
      </button>
    </h2>
  );
}
