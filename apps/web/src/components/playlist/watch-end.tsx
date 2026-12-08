"use client";

import { motion } from "framer-motion";
import { Check, RotateCcw, X } from "lucide-react";
import { playerName } from "@scoutable/shared/lib/events";
import type { PlayByPlayEvent } from "@scoutable/shared/types/match";
import { useCopy } from "@/lib/i18n";
import { PLAYLISTS_COPY } from "@/lib/i18n/messages/playlists";
import { WATCH_COPY } from "@/lib/i18n/messages/watch";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { PlayFace } from "./play-card";

/**
 * The end of a playlist, on the footage (Instagram's "You're all caught up",
 * Duolingo's lesson end in a small dose): a check that springs in, how many
 * clips were watched, the player's own plays as a row of faces, and one way
 * on: their plays again, or from the top. No confetti.
 */
export function WatchEnd({
  total,
  mine,
  colour,
  photoFor,
  onRewatchMine,
  onRestart,
  onClose,
}: {
  total: number;
  /** The signed-in player's own clips, in playlist order. */
  mine: { key: string; event: PlayByPlayEvent }[];
  colour?: string;
  photoFor: (event: PlayByPlayEvent) => string | null;
  onRewatchMine: () => void;
  onRestart: () => void;
  onClose: () => void;
}) {
  const t = useCopy(PLAYLISTS_COPY);
  const w = useCopy(WATCH_COPY);
  const reduced = useReducedMotionSafe();
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="dark absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center text-white backdrop-blur-md"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={w.close}
        className="absolute top-2 right-2 flex size-9 items-center justify-center rounded-full text-white/80 outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60"
      >
        <X className="size-5" />
      </button>
      <motion.span
        initial={reduced ? false : { scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ ...springs.settle, delay: 0.05 }}
        className="flex size-11 items-center justify-center rounded-full"
        style={{ background: colour ?? "#ffffff", color: "#111" }}
      >
        <Check className="size-6 stroke-[3]" />
      </motion.span>
      <p className="type-title text-[22px] text-white">{w.allWatched(total)}</p>
      {mine.length > 0 && (
        <div className="flex items-center gap-2">
          <span className="flex -space-x-2">
            {mine.slice(0, 5).map((m) => (
              <PlayFace key={m.key} name={playerName(m.event)} photoUrl={photoFor(m.event)} size={30} className="ring-2 ring-black" />
            ))}
          </span>
          <span className="text-callout text-white/75">
            {w.yourPlays} · {mine.length}
          </span>
        </div>
      )}
      <button
        type="button"
        onClick={mine.length > 0 ? onRewatchMine : onRestart}
        className="mt-1 flex h-10 items-center gap-2 rounded-[10px] bg-white px-4 text-[15px] font-semibold text-[#111] outline-none transition-transform duration-100 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-white/60"
      >
        <RotateCcw className="size-4" />
        {mine.length > 0 ? w.rewatchMine : w.restart}
      </button>
      <span className="sr-only">{t.clips}</span>
    </motion.div>
  );
}
