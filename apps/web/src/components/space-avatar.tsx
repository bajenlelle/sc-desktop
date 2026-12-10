"use client";

import { useState } from "react";
import { User } from "lucide-react";
import { cn } from "@/lib/utils";

function orgInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

/**
 * A space's badge. A club wears its crest (organizations.logo_url) on white,
 * contained, so any shape of logo sits in the same square; without one, its
 * initials on ink. A personal space is a person. Square on purpose: teams are
 * round, spaces never are. The crest fades in once loaded, so a slow or
 * broken one never flashes; a broken one falls back to the initials.
 */
export function SpaceAvatar({
  name,
  personal,
  logoUrl,
  className,
}: {
  name: string;
  personal: boolean;
  logoUrl?: string | null;
  className?: string;
}) {
  const [loaded, setLoaded] = useState<string | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const crest = !personal && logoUrl && broken !== logoUrl ? logoUrl : null;
  return (
    <span
      className={cn(
        "relative flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md text-[11px] font-semibold",
        personal
          ? "bg-fill-2 text-muted-foreground"
          : crest
            ? "bg-white ring-1 ring-inset ring-separator"
            : "bg-foreground text-background",
        className,
      )}
    >
      {personal ? (
        <User className="size-4" />
      ) : crest ? (
        // eslint-disable-next-line @next/next/no-img-element -- club crest from storage or the league CDN, sized by CSS
        <img
          src={crest}
          alt=""
          draggable={false}
          onLoad={() => setLoaded(crest)}
          onError={() => setBroken(crest)}
          className={cn(
            "absolute inset-[12%] size-[76%] object-contain transition-opacity duration-150 motion-reduce:transition-none",
            loaded === crest ? "opacity-100" : "opacity-0",
          )}
        />
      ) : (
        orgInitials(name)
      )}
    </span>
  );
}
