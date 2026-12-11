"use client";

import { Fragment, type ReactNode } from "react";
import { motion } from "framer-motion";
import { Check, MessageSquare, PenLine, Play, Quote } from "lucide-react";
import { formatGameClock, playerName } from "@scoutable/shared/lib/events";
import { scoreAfter, type ScoreAfter } from "@scoutable/shared/lib/watch-story";
import { cn } from "@/lib/utils";
import { ClipFrame } from "./clip-frame";
import { PlayFace } from "./play-card";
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
 * One clip in the queue (Spotify's queue: a face on every row): the player's
 * portrait, the play in bold, their name, and the clock with the score it
 * left. Watched rows dim with a check, so watched and unwatched never look
 * alike; the playing row carries the springing highlight. The signed-in
 * player's own plays get a ring in their colour (`mine`); a coach's note or
 * drawing is a small mark at the end.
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
  photoUrl = null,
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
  /** The signed-in player made this play: their colour, else undefined. */
  mine?: string;
  photoUrl?: string | null;
  onPlay: () => void;
}) {
  const t = useCopy(PLAYLISTS_COPY);
  const score = scoreAfter(event);
  return (
    <div {...pressable(onPlay, { space: false })} data-row-key={rowKey} aria-current={active || undefined} className={cn(rowClass, "gap-3 pl-4")}>
      {active && <ActiveRowPill />}
      <span className={cn("relative z-10 flex items-center py-2 transition-opacity duration-200", watched && !active && "opacity-55")}>
        <PlayFace name={playerName(event)} photoUrl={photoUrl} size={40} ring={mine} />
      </span>
      <span className={cn("relative z-10 flex min-w-0 flex-1 flex-col justify-center py-2 transition-opacity duration-200", watched && !active && "opacity-55")}>
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-[15px] font-bold text-foreground">{t.eventLabel(event)}</span>
          <span className="truncate text-[15px] text-foreground">
            {playerName(event)}
            {mine && <span className="sr-only"> ({t.yourPlay})</span>}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-1 text-subheadline text-muted-foreground nums">
          <span className="shrink-0">{t.period(event.period)}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0">{formatGameClock(event.gameClockTime)}</span>
          {score && (
            <>
              <span aria-hidden>·</span>
              <span className="shrink-0">
                <span className={score.scored === 1 ? "font-semibold text-foreground" : undefined}>{score.home}</span>–
                <span className={score.scored === 2 ? "font-semibold text-foreground" : undefined}>{score.away}</span>
              </span>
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
          <span className="flex h-3.5 items-end gap-[2px]" aria-label={t.playing}>
            {[0, 1, 2].map((i) => (
              <span key={i} className="eq-bar w-[3px] rounded-full bg-foreground" style={{ animationDelay: `${i * 120}ms` }} />
            ))}
          </span>
        ) : watched ? (
          <span className="flex size-5 items-center justify-center rounded-full bg-fill-2" aria-label={t.watchedMark}>
            <Check className="size-3 stroke-[3] text-foreground" />
          </span>
        ) : (
          <span className="size-5" aria-hidden />
        )}
      </span>
    </div>
  );
}

/**
 * A coach's own clip of a stretch of the game, read as any clip (a player
 * needn't know it isn't a play): the first person in it as the face (a real
 * frame of the clip when it names nobody), its name in bold where a play's
 * kind goes ("Klipp" without one), who is in it where a play's player goes,
 * and the period and clock on the line under it, as a play's. Its labels are
 * the coach's and never shown. Watched, playing and the signed-in player's
 * ring as a play's row.
 */
export function WatchCustomRow({
  rowKey,
  title,
  people,
  when,
  score = null,
  face,
  frameUrl,
  matchTitle,
  note,
  drawings = 0,
  watched,
  active,
  mine,
  onPlay,
}: {
  rowKey: string;
  title: string;
  /** "Ali Kılıç, Sam Berg"; empty when it names nobody. */
  people: string;
  /** Where it starts: "P2" and "01:55"; null when the game can't tell. */
  when: { period: string; clock: string | null } | null;
  /** The score its key play left, as that play's row shows it; null without a key play. */
  score?: ScoreAfter | null;
  /** The first person in it; null when it names nobody. */
  face: { name: string; photoUrl: string | null } | null;
  /** The clip's file, for a frame when there is no face. */
  frameUrl: string;
  /** Shown in multi-game playlists only. */
  matchTitle?: string;
  note?: string;
  drawings?: number;
  watched: boolean;
  active: boolean;
  /** The signed-in player is in it: their colour, else undefined. */
  mine?: string;
  onPlay: () => void;
}) {
  const t = useCopy(PLAYLISTS_COPY);
  const meta: ReactNode[] = [when?.period, when?.clock].filter((m): m is string => !!m);
  if (score)
    meta.push(
      <>
        <span className={score.scored === 1 ? "font-semibold text-foreground" : undefined}>{score.home}</span>–
        <span className={score.scored === 2 ? "font-semibold text-foreground" : undefined}>{score.away}</span>
      </>,
    );
  if (matchTitle) meta.push(matchTitle);
  return (
    <div {...pressable(onPlay, { space: false })} data-row-key={rowKey} aria-current={active || undefined} className={cn(rowClass, "gap-3 pl-4")}>
      {active && <ActiveRowPill />}
      <span className={cn("relative z-10 flex items-center py-2 transition-opacity duration-200", watched && !active && "opacity-55")}>
        {face ? (
          <PlayFace name={face.name} photoUrl={face.photoUrl} size={40} ring={mine} />
        ) : (
          <ClipFrame url={frameUrl} rounded="rounded-full" className="size-10" />
        )}
      </span>
      <span className={cn("relative z-10 flex min-w-0 flex-1 flex-col justify-center py-2 transition-opacity duration-200", watched && !active && "opacity-55")}>
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className={cn("text-[15px] font-bold text-foreground", people ? "max-w-[60%] shrink-0 truncate" : "truncate")}>{title}</span>
          {people && <span className="truncate text-[15px] text-foreground">{people}</span>}
          {mine && <span className="sr-only"> ({t.yourPlay})</span>}
        </span>
        {meta.length > 0 && (
          <span className="flex min-w-0 items-center gap-1 text-subheadline text-muted-foreground nums">
            {meta.map((m, i) => (
              <Fragment key={i}>
                {i > 0 && <span aria-hidden>·</span>}
                <span className={i === meta.length - 1 && matchTitle ? "truncate" : "shrink-0"}>{m}</span>
              </Fragment>
            ))}
          </span>
        )}
      </span>
      <span className="relative z-10 flex shrink-0 items-center gap-1.5">
        {note && (
          <MessageSquare aria-label={t.noteFromCoach} className="size-3.5 text-muted-foreground"><title>{note}</title></MessageSquare>
        )}
        {drawings > 0 && (
          <PenLine aria-label={t.drawingsOnClip} className="size-3.5 text-muted-foreground"><title>{t.drawingsOnClip}</title></PenLine>
        )}
        {active ? (
          <span className="flex h-3.5 items-end gap-[2px]" aria-label={t.playing}>
            {[0, 1, 2].map((i) => (
              <span key={i} className="eq-bar w-[3px] rounded-full bg-foreground" style={{ animationDelay: `${i * 120}ms` }} />
            ))}
          </span>
        ) : watched ? (
          <span className="flex size-5 items-center justify-center rounded-full bg-fill-2" aria-label={t.watchedMark}>
            <Check className="size-3 stroke-[3] text-foreground" />
          </span>
        ) : (
          <span className="size-5" aria-hidden />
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
      <span className="relative z-10 flex min-w-0 flex-1 items-center gap-3 py-2 pl-4">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-fill-2" aria-hidden>
          <Quote className="size-4 text-foreground" />
        </span>
        <span className="truncate text-[15px] text-foreground">{card.text || t.textCard}</span>
      </span>
      {active && (
        <span className="relative z-10 flex shrink-0 items-center">
          <Play aria-label={t.showing} className="size-3.5 fill-current text-foreground" />
        </span>
      )}
    </div>
  );
}
