"use client";

import { motion } from "framer-motion";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import type { PlayerCopy } from "@/lib/player-copy";
import type { FormBar } from "@scoutable/shared/lib/player-games";

const HEIGHT = 84;

/**
 * The season's shape: points per game, oldest to newest. Wins wear the team
 * colour, losses a pale tint of it, a game not played is a stub on the line.
 * The bars grow once on load; tapping one jumps to that game in the log.
 */
export function FormChart({
  bars,
  t,
  onPick,
  sentence,
}: {
  bars: FormBar[];
  t: PlayerCopy;
  onPick: (id: string) => void;
  /** One plain line under the chart: the newest games against the season (Strava puts the words under the numbers). */
  sentence?: string | null;
}) {
  const reduced = useReducedMotionSafe();
  const max = Math.max(1, ...bars.map((b) => b.pts ?? 0));
  return (
    <section>
      <div className="flex items-baseline justify-between px-0.5 pb-3">
        <h3 className="text-subheadline font-semibold text-muted-foreground">{t.formTitle}</h3>
        <span className="text-callout text-muted-foreground">{t.formUnit}</span>
      </div>
      <div className="flex items-end gap-[5px] border-b border-separator px-0.5" style={{ height: HEIGHT + 22 }} role="list">
        {bars.map((b, i) => {
          const h = b.pts === null ? 3 : Math.max(6, (b.pts / max) * HEIGHT);
          return (
            <button
              key={b.id}
              type="button"
              role="listitem"
              aria-label={b.pts === null ? t.didNotPlay : `${b.pts} ${t.stat("pts", b.pts)}`}
              onClick={() => onPick(b.id)}
              className="relative flex h-full min-w-0 flex-1 cursor-default items-end outline-none focus-visible:ring-2 focus-visible:ring-selection"
            >
              <motion.span
                initial={reduced ? false : { scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{ ...springs.standard, delay: reduced ? 0 : 0.15 + i * 0.025 }}
                className="block w-full origin-bottom rounded-t-[3px] transition-colors duration-500"
                style={{
                  height: h,
                  background:
                    b.pts === null
                      ? "var(--separator-strong)"
                      : b.result === "W"
                        ? "var(--team)"
                        : "color-mix(in srgb, var(--team) 28%, var(--background))",
                }}
              />
              {b.best && b.pts !== null && (
                <span
                  className="type-hero absolute left-1/2 -translate-x-1/2 text-[14px] text-foreground"
                  style={{ bottom: h + 4 }}
                >
                  {b.pts}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="flex gap-4 px-0.5 pt-2 text-caption text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <i className="inline-block size-2 rounded-[2px]" style={{ background: "var(--team)" }} />
          {t.win}
        </span>
        <span className="flex items-center gap-1.5">
          <i className="inline-block size-2 rounded-[2px]" style={{ background: "color-mix(in srgb, var(--team) 28%, var(--background))" }} />
          {t.loss}
        </span>
      </div>
      {sentence && <p className="px-0.5 pt-3 text-body text-foreground">{sentence}</p>}
    </section>
  );
}
