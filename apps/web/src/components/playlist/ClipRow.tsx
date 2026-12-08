"use client";

import { motion } from "framer-motion";
import { Check, MessageSquare, PenLine, Play, Type } from "lucide-react";
import { formatGameClock, playerName } from "@scoutable/shared/lib/events";
import type { PlayByPlayEvent, PlaylistTextCard } from "@scoutable/shared/types/match";
import { pressable } from "@/lib/pressable";
import { springs } from "@/lib/motion";
import { useCopy } from "@/lib/i18n";
import { PLAYLISTS_COPY } from "@/lib/i18n/messages/playlists";

const rowClass =
  "group relative flex min-h-11 w-full cursor-default select-none items-stretch gap-2 pr-3 text-left outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection pointer-coarse:min-h-14";

/**
 * The one highlight that follows the playing item: a single element that
 * springs from row to row rather than a class that appears and vanishes.
 */
function ActiveRowPill() {
  return (
    <motion.div
      layoutId="active-row"
      transition={springs.standard}
      aria-hidden
      className="pointer-events-none absolute inset-y-0.5 inset-x-1 rounded-md bg-fill-2"
    />
  );
}

// Rows are pressable divs, not <button>s, so long names truncate (see
// pressable.ts). Space stays play/pause; Return plays the row.

/**
 * One clip in a recipient's playlist: the event and player, then period,
 * clock, team and (in multi-game playlists) the game; whether it has been
 * watched, and a mark when the coach left a note: the note itself shows on
 * the clip, the row only says there is one (the full text on hover). The
 * playing row carries the springing highlight. The event is a neutral chip:
 * colour is kept for the player's own plays, a thin marker in their team's
 * colour down the row's left edge (`mine`).
 */
export function WatchClipRow({
  rowKey,
  event,
  matchTitle,
  note,
  drawings = 0,
  watched,
  active,
  mine,
  onPlay,
}: {
  rowKey: string;
  event: PlayByPlayEvent;
  /** Shown in multi-game playlists only. */
  matchTitle?: string;
  note?: string;
  /** How many drawings the coach made on the clip. */
  drawings?: number;
  watched: boolean;
  active: boolean;
  /** The signed-in player made this play: the marker's colour (their team's), else undefined. */
  mine?: string;
  onPlay: () => void;
}) {
  const t = useCopy(PLAYLISTS_COPY);
  return (
    <div {...pressable(onPlay, { space: false })} data-row-key={rowKey} aria-current={active || undefined} className={rowClass}>
      {active && <ActiveRowPill />}
      <span
        className="relative z-10 my-2 w-[3px] shrink-0 self-stretch rounded-full"
        style={mine ? { background: mine } : undefined}
        aria-hidden
      />
      <span className="relative z-10 flex min-w-0 flex-1 flex-col justify-center py-1.5 pl-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="inline-flex shrink-0 items-center rounded-full bg-fill-2 px-2 py-px text-[11px] font-medium text-foreground pointer-coarse:text-xs">
            {t.eventLabel(event)}
          </span>
          <span className="truncate text-sm font-medium">
            {playerName(event)}
            {mine && <span className="sr-only"> ({t.yourPlay})</span>}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-1 text-subheadline text-muted-foreground nums">
          <span className="shrink-0">{t.period(event.period)}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0">{formatGameClock(event.gameClockTime)}</span>
          {event.eventTeam?.teamName && (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{event.eventTeam.teamName}</span>
            </>
          )}
          {matchTitle && (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{matchTitle}</span>
            </>
          )}
        </span>
      </span>
      <span className="relative z-10 flex shrink-0 items-center gap-1.5">
        {note && (
          <MessageSquare aria-label={t.noteFromCoach} className="size-3.5 text-muted-foreground"><title>{note}</title></MessageSquare>
        )}
        {drawings > 0 && (
          <PenLine aria-label={t.drawingsOnClip} className="size-3.5 text-muted-foreground"><title>{t.drawingsOnClip}</title></PenLine>
        )}
        {active ? (
          <Play aria-label={t.playing} className="size-3.5 fill-current text-foreground" />
        ) : watched ? (
          <Check aria-label={t.watchedMark} className="size-3.5 text-muted-foreground" />
        ) : (
          <span className="size-3.5" aria-hidden />
        )}
      </span>
    </div>
  );
}

export function WatchTextCardRow({
  rowKey,
  card,
  active,
  onPlay,
}: {
  rowKey: string;
  card: PlaylistTextCard;
  active: boolean;
  onPlay: () => void;
}) {
  const t = useCopy(PLAYLISTS_COPY);
  return (
    <div {...pressable(onPlay, { space: false })} data-row-key={rowKey} aria-current={active || undefined} className={rowClass}>
      {active && <ActiveRowPill />}
      <span className="relative z-10 w-[3px] shrink-0 self-stretch" aria-hidden />
      <span className="relative z-10 flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-1">
        <Type className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate text-sm italic text-muted-foreground">{card.text || t.textCard}</span>
      </span>
      {active && (
        <span className="relative z-10 flex shrink-0 items-center">
          <Play aria-label={t.showing} className="size-3.5 fill-current text-foreground" />
        </span>
      )}
    </div>
  );
}
