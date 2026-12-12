import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

/**
 * A spinner line that shows only when the wait is long enough to need one. A read that answers within `delay`
 * leaves the space empty and the page simply arrives, instead of a spinner blinking in and out (the game page's
 * views re-read the game as the coach switches between them).
 */
export function DelayedSpinner({ label, delay = 300 }: { label: string; delay?: number }) {
  const [shown, setShown] = useState(delay <= 0);
  useEffect(() => {
    if (delay <= 0) return;
    const timer = window.setTimeout(() => setShown(true), delay);
    return () => window.clearTimeout(timer);
  }, [delay]);
  return (
    <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground" role="status" aria-live="polite">
      {shown && (
        <>
          <Loader2 className="size-4 animate-spin" />
          {label}
        </>
      )}
    </div>
  );
}
