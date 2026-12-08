"use client";

import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { cn } from "@/lib/utils";

/** True once the element has come within a screen of the viewport (then stays true). */
function useNearScreen<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true); // eslint-disable-line react-hooks/set-state-in-effect -- no observer: load at once
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "100% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return [ref, near];
}

/**
 * A playlist's picture: a real frame from its first clip (a muted video at
 * 1 s, mounted only once it nears the screen), on a neutral fill with a play
 * glyph until the frame shows or when there is no clip. `children` sit on
 * top (a label, a progress bar).
 */
export function ClipFrame({
  url,
  className,
  rounded = "rounded-[10px]",
  children,
}: {
  url: string | null | undefined;
  className?: string;
  rounded?: string;
  children?: React.ReactNode;
}) {
  const [ref, near] = useNearScreen<HTMLSpanElement>();
  const [state, setState] = useState<"loading" | "shown" | "failed">("loading");
  const src = url && state !== "failed" ? url : null;
  return (
    <span ref={ref} aria-hidden className={cn("relative flex shrink-0 items-center justify-center overflow-hidden bg-fill-2", rounded, className)}>
      {src && near && (
        <video
          muted
          playsInline
          preload="metadata"
          tabIndex={-1}
          src={`${src}#t=1`}
          // Safari may hold back loadeddata under preload="metadata"; the seek to #t=1 still lands.
          onLoadedData={() => setState("shown")}
          onSeeked={() => setState("shown")}
          onCanPlay={() => setState("shown")}
          onError={() => setState("failed")}
          className={cn("absolute inset-0 size-full object-cover transition-opacity duration-300", state === "shown" ? "opacity-100" : "opacity-0")}
        />
      )}
      {state !== "shown" && <Play className="size-[22%] max-h-6 max-w-6 fill-muted-foreground/40 text-transparent" />}
      <span className={cn("pointer-events-none absolute inset-0 ring-1 ring-black/5 ring-inset dark:ring-white/10", rounded)} />
      {children}
    </span>
  );
}
