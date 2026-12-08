import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A filter you switch on and off, as on the web: ink when on, a quiet fill
 * when off, a press that gives a little. For filters that can be on together;
 * one choice out of a few is a SegmentedControl, which looks the same and
 * springs between its pills.
 */
export function Chip({
  on,
  className,
  ...props
}: React.ComponentProps<"button"> & { on: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium whitespace-nowrap outline-none",
        "transition-[background-color,color,transform] duration-100 active:scale-[0.97] disabled:opacity-40 disabled:active:scale-100",
        "focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-1 focus-visible:ring-offset-background [&_svg]:size-3.5",
        on ? "bg-foreground text-background" : "bg-fill-1 text-foreground hover:bg-fill-2",
        className,
      )}
      {...props}
    />
  );
}
