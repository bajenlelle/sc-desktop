"use client";

import { Play } from "lucide-react";
import { useCopy } from "@/lib/i18n";
import { ONBOARDING_COPY } from "@/lib/i18n/messages/onboarding";

/**
 * What each role gets, drawn with the app's own parts instead of an icon: a
 * player sees a stat line and a form chart, a coach sees clips. Pictures of
 * the product (Strava's feed card on its welcome screen), never a person.
 */
export function RolePicture({ role }: { role: "player" | "coach" }) {
  const t = useCopy(ONBOARDING_COPY);
  if (role === "player") {
    const bars = [9, 14, 7, 16, 24];
    return (
      <span className="flex w-full items-end justify-between gap-3">
        <span className="flex items-baseline gap-1">
          <span className="type-hero text-[44px] text-foreground">24</span>
          <span className="text-[12px] font-semibold tracking-wide text-muted-foreground">{t.picturePts}</span>
        </span>
        <span className="flex h-11 items-end gap-[3px]">
          {bars.map((b, i) => (
            <span
              key={i}
              className={i === bars.length - 1 ? "w-[5px] rounded-full bg-foreground" : "w-[5px] rounded-full bg-fill-4"}
              style={{ height: `${(b / 24) * 100}%` }}
            />
          ))}
        </span>
      </span>
    );
  }
  return (
    <span className="flex w-full flex-col gap-1.5">
      {t.pictureClips.map((clip) => (
        <span key={clip.play} className="flex items-center gap-2">
          <span className="flex h-[24px] w-[38px] shrink-0 items-center justify-center rounded-[5px] bg-fill-3">
            <Play className="size-2.5 fill-foreground text-foreground" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12px] leading-tight font-semibold text-foreground">{clip.play}</span>
            <span className="block text-[10px] leading-tight text-muted-foreground tabular-nums">{clip.time}</span>
          </span>
        </span>
      ))}
    </span>
  );
}
