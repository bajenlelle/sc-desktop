"use client";

import { useState } from "react";
import { playerPhotoSources } from "@scoutable/shared/lib/player-photos";
import { cn } from "@/lib/utils";

const MEDIA_BASE = process.env.NEXT_PUBLIC_R2_PUBLIC_URL ?? null;

/** A league player's photo, or their shirt number (else initials) in a round chip. */
export function PlayerAvatar({
  photoKey,
  number,
  name,
  size = 36,
  className,
}: {
  photoKey: string | null;
  number: string | null;
  name: string;
  size?: number;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const sources = broken ? null : playerPhotoSources(MEDIA_BASE, photoKey, size);
  const style = { width: size, height: size };
  if (sources) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- league photos from the media bucket, sized by CSS
      <img
        src={sources.src}
        srcSet={sources.srcSet}
        alt=""
        style={style}
        className={cn("shrink-0 rounded-full bg-fill-1 object-cover ring-1 ring-separator", className)}
        onError={() => setBroken(true)}
      />
    );
  }
  const fallback =
    number ??
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("");
  return (
    <span
      style={{ ...style, fontSize: Math.max(11, Math.round(size * 0.36)) }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-fill-2 font-semibold text-muted-foreground tabular-nums ring-1 ring-separator",
        className,
      )}
    >
      {fallback}
    </span>
  );
}
