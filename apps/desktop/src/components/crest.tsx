import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A team's crest in a list (lib/team-crests.ts): a white circle with the logo
 * contained in it, or a quiet fill circle where the league has none. Never
 * initials. The logo fades in once it has loaded, so a slow or broken one
 * never flashes or shifts the row.
 */
export function Crest({ url, size = 22, className }: { url: string | null | undefined; size?: number; className?: string }) {
  const [state, setState] = useState<"loading" | "shown" | "broken">("loading");
  const style = { width: size, height: size };
  return (
    <span
      aria-hidden
      style={style}
      className={cn("relative block shrink-0 overflow-hidden rounded-full ring-1 ring-separator", url && state !== "broken" ? "bg-white" : "bg-fill-2", className)}
    >
      {url && state !== "broken" && (
        <img
          src={url}
          alt=""
          draggable={false}
          onLoad={() => setState("shown")}
          onError={() => setState("broken")}
          className={cn("absolute inset-[8%] size-[84%] object-contain transition-opacity duration-150 motion-reduce:transition-none", state === "shown" ? "opacity-100" : "opacity-0")}
        />
      )}
    </span>
  );
}
