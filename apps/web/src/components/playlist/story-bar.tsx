"use client";

import { useEffect, useRef } from "react";
import { storyBarMode } from "@scoutable/shared/lib/watch-story";
import { cn } from "@/lib/utils";

export interface StorySegment {
  key: string;
  watched: boolean;
  /** The signed-in player made the play: drawn in their colour. */
  mine: boolean;
  /** The coach left a note on it: a dot above the segment. */
  note: boolean;
}

/**
 * The playlist as Instagram's story bar, along the top of the footage: one
 * segment per clip, the watched ones filled, the playing one filling with the
 * video. The player's own plays wear their colour, a coach's note is a dot.
 * A long playlist is one line with marks instead (segments too thin to read).
 */
export function StoryBar({
  segments,
  activeKey,
  video,
  colour,
  className,
}: {
  segments: StorySegment[];
  activeKey: string | null;
  video: HTMLVideoElement | null;
  /** The player's colour for their own plays; white otherwise. */
  colour?: string;
  className?: string;
}) {
  const liveRef = useRef<HTMLSpanElement | null>(null);
  const activeIndex = activeKey ? segments.findIndex((s) => s.key === activeKey) : -1;

  // The playing segment follows the video frame by frame without re-rendering the bar.
  useEffect(() => {
    if (!video || activeIndex < 0) return;
    let raf = 0;
    const tick = () => {
      const el = liveRef.current;
      if (el) {
        const d = video.duration;
        const p = d > 0 && Number.isFinite(d) ? Math.min(1, video.currentTime / d) : 0;
        el.style.transform = `scaleX(${p})`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [video, activeIndex]);

  if (segments.length === 0) return null;
  const mode = storyBarMode(segments.length);
  const mineColour = colour ?? "#ffffff";

  if (mode === "line") {
    const watched = segments.filter((s) => s.watched).length;
    return (
      <div className={cn("relative h-[3px] w-full rounded-full bg-white/30", className)} aria-hidden>
        <span className="absolute inset-y-0 left-0 rounded-full bg-white" style={{ width: `${(watched / segments.length) * 100}%` }} />
        {segments.map((s, i) =>
          s.mine ? (
            <span
              key={s.key}
              className="absolute -top-[2px] h-[7px] w-[3px] rounded-full"
              style={{ left: `${(i / segments.length) * 100}%`, background: mineColour }}
            />
          ) : null,
        )}
      </div>
    );
  }

  return (
    <div className={cn("flex w-full items-end gap-[3px]", className)} aria-hidden>
      {segments.map((s, i) => {
        const active = i === activeIndex;
        const fill = s.mine ? mineColour : "#ffffff";
        return (
          <span key={s.key} className="relative flex-1">
            {s.note && <span className="absolute -top-[6px] left-1/2 size-[4px] -translate-x-1/2 rounded-full bg-white/90" />}
            <span className={cn("block h-[3px] overflow-hidden rounded-full", s.mine ? "bg-white/40" : "bg-white/30")}>
              {active ? (
                <span ref={liveRef} className="block h-full origin-left rounded-full" style={{ background: fill, transform: "scaleX(0)" }} />
              ) : (
                <span
                  className="block h-full origin-left rounded-full transition-transform duration-300"
                  style={{ background: fill, transform: `scaleX(${s.watched ? 1 : 0})` }}
                />
              )}
            </span>
          </span>
        );
      })}
    </div>
  );
}
