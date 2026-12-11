"use client";

import { useState } from "react";
import { motion, type PanInfo } from "framer-motion";
import { formatGameClock, playerName } from "@scoutable/shared/lib/events";
import { scoreAfter, shotSpot, type MyPart, type ScoreAfter, type ShotSpot } from "@scoutable/shared/lib/watch-story";
import type { PlayByPlayEvent } from "@scoutable/shared/types/match";
import { useCopy } from "@/lib/i18n";
import { PLAYLISTS_COPY } from "@/lib/i18n/messages/playlists";
import { WATCH_COPY } from "@/lib/i18n/messages/watch";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { ClipFrame } from "./clip-frame";

/** "Ali Kılıç" → "AK". */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

/**
 * The player in a play: their league portrait in a circle (a cut-out on
 * white, so it sits on a white disc), else their initials. A ring in the
 * signed-in player's colour when it's them.
 */
export function PlayFace({
  name,
  photoUrl,
  size,
  ring,
  className,
}: {
  name: string;
  photoUrl: string | null;
  size: number;
  /** The ring's colour when the play is the signed-in player's. */
  ring?: string;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const show = photoUrl && !broken;
  return (
    <span
      className={cn("relative flex shrink-0 items-center justify-center overflow-hidden rounded-full", show ? "bg-white" : "bg-fill-2", className)}
      style={{
        width: size,
        height: size,
        boxShadow: ring ? `0 0 0 2px var(--background), 0 0 0 4px ${ring}` : "inset 0 0 0 1px var(--separator)",
      }}
    >
      {show ? (
        // eslint-disable-next-line @next/next/no-img-element -- league photos from the media bucket, sized by CSS
        <img src={photoUrl} alt="" onError={() => setBroken(true)} className="size-full object-cover object-top" />
      ) : (
        <span className="font-semibold text-muted-foreground" style={{ fontSize: Math.round(size * 0.36) }}>
          {initials(name)}
        </span>
      )}
    </span>
  );
}

/**
 * A half court, basket at the top, with a dot where the shot was taken:
 * filled when it went in, a ring when it didn't. Drawn in the text colour.
 */
function MiniCourt({ spot, colour }: { spot: ShotSpot; colour: string }) {
  // Feed space (basket at the left, x 0–50 along, y 0–100 across) to a 60 × 56 box with the basket at the top.
  const W = 60;
  const H = 56;
  const cx = (spot.y / 100) * W;
  const cy = (spot.x / 50) * H;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-14 w-[60px] shrink-0 text-foreground" aria-hidden>
      <rect x="0.5" y="0.5" width={W - 1} height={H - 1} rx="4" fill="none" stroke="currentColor" strokeOpacity="0.18" />
      {/* The key and the three-point line, roughly to scale (15 m wide, 14 m deep). */}
      <rect x={W / 2 - 9.8} y="0.5" width="19.6" height="23" fill="none" stroke="currentColor" strokeOpacity="0.18" />
      <path d={`M 3.6 0.5 L 3.6 11 A 26.8 26.8 0 0 0 56.4 11 L 56.4 0.5`} fill="none" stroke="currentColor" strokeOpacity="0.18" />
      <circle cx={W / 2} cy="6.3" r="1.6" fill="none" stroke="currentColor" strokeOpacity="0.45" />
      <motion.circle
        key={`${cx}-${cy}`}
        cx={cx}
        cy={cy}
        r={spot.made ? 3.6 : 3.2}
        fill={spot.made ? colour : "none"}
        stroke={colour}
        strokeWidth={spot.made ? 0 : 1.6}
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={springs.settle}
        style={{ transformOrigin: `${cx}px ${cy}px` }}
      />
    </svg>
  );
}

/**
 * The playing clip as a card under the footage (TikTok's caption, the NBA
 * app's game story): the player's face, the play large, their name, the
 * clock and the score it left with the scoring side bold, and for a shot a
 * little court with where it was taken. Arrows either side and a swipe move
 * through the playlist.
 */
export function PlayCard({
  event,
  photoUrl,
  part,
  colour,
  position,
  total,
  canPrev,
  canNext,
  onPrev,
  onNext,
}: {
  event: PlayByPlayEvent;
  photoUrl: string | null;
  part: MyPart | null;
  /** The signed-in player's colour. */
  colour?: string;
  position: number;
  total: number;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}) {
  const t = useCopy(PLAYLISTS_COPY);
  const w = useCopy(WATCH_COPY);
  const reduced = useReducedMotionSafe();
  const name = playerName(event);
  const score = scoreAfter(event);
  const spot = shotSpot(event);
  const mine = part === "actor";
  const accent = colour ?? "var(--foreground)";

  function onDragEnd(_: unknown, info: PanInfo) {
    if (info.offset.x < -60 && canNext) onNext();
    else if (info.offset.x > 60 && canPrev) onPrev();
  }

  return (
    <div className="px-4 py-3">
      <motion.div
        key={event.eventId}
        drag={reduced ? false : "x"}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.25}
        onDragEnd={onDragEnd}
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={springs.standard}
        className="flex min-w-0 cursor-grab touch-pan-y items-center gap-3 active:cursor-grabbing"
        aria-label={`${w.previous} / ${w.next}`}
      >
        <PlayFace name={name} photoUrl={photoUrl} size={56} ring={mine ? accent : undefined} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="type-hero truncate text-[30px] uppercase">{t.eventLabel(event)}</span>
            {spot && <span className="shrink-0 text-callout text-muted-foreground nums">{w.metres(spot.metres.toLocaleString("sv-SE"))}</span>}
          </div>
          <p className="flex min-w-0 items-center gap-2 text-[15px] font-semibold text-foreground">
            <span className="truncate">{name}</span>
            {part && (
              <span
                className="inline-flex shrink-0 items-center rounded-full px-1.5 py-px text-[11px] font-bold tracking-wide uppercase"
                style={mine ? { background: accent, color: "var(--background)" } : { boxShadow: `inset 0 0 0 1px ${accent}`, color: accent }}
              >
                {mine ? w.you : w.onCourt}
              </span>
            )}
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-callout text-muted-foreground nums">
            <span>
              {t.period(event.period)} · {formatGameClock(event.gameClockTime)}
            </span>
            {score && (
              <>
                <span aria-hidden>·</span>
                <span>
                  <span className={score.scored === 1 ? "font-bold text-foreground" : undefined}>{score.home}</span>–
                  <span className={score.scored === 2 ? "font-bold text-foreground" : undefined}>{score.away}</span>
                </span>
              </>
            )}
            <span aria-hidden>·</span>
            <span>{w.position(position, total)}</span>
          </p>
        </div>
        {spot && <MiniCourt spot={spot} colour={mine ? accent : "var(--foreground)"} />}
      </motion.div>
      {(canPrev || canNext) && <span className="sr-only">{w.swipeHint}</span>}
    </div>
  );
}

/**
 * A coach's own clip as the card under the footage, built like the play's:
 * the first person in it (a frame of the clip when it names nobody), its
 * title large (its name, else "Klipp", where a play's kind goes), who is in
 * it with "Du" when the signed-in player is, and the period, clock and its
 * place in the playlist as a play's card says them. Its labels are the
 * coach's and never shown.
 */
export function CustomClipCard({
  clipKey,
  title,
  people,
  when,
  score = null,
  face,
  frameUrl,
  mine,
  colour,
  position,
  total,
  canPrev,
  canNext,
  onPrev,
  onNext,
}: {
  clipKey: string;
  title: string;
  people: string;
  /** Where it starts: "P2" and "01:55"; null when the game can't tell. */
  when: { period: string; clock: string | null } | null;
  /** The score its key play left, as that play's card shows it; null without a key play. */
  score?: ScoreAfter | null;
  face: { name: string; photoUrl: string | null } | null;
  frameUrl: string;
  mine: boolean;
  /** The signed-in player's colour. */
  colour?: string;
  position: number;
  total: number;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}) {
  const w = useCopy(WATCH_COPY);
  const reduced = useReducedMotionSafe();
  const accent = colour ?? "var(--foreground)";

  function onDragEnd(_: unknown, info: PanInfo) {
    if (info.offset.x < -60 && canNext) onNext();
    else if (info.offset.x > 60 && canPrev) onPrev();
  }

  return (
    <div className="px-4 py-3">
      <motion.div
        key={clipKey}
        drag={reduced ? false : "x"}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.25}
        onDragEnd={onDragEnd}
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={springs.standard}
        className="flex min-w-0 cursor-grab touch-pan-y items-center gap-3 active:cursor-grabbing"
        aria-label={`${w.previous} / ${w.next}`}
      >
        {face ? (
          <PlayFace name={face.name} photoUrl={face.photoUrl} size={56} ring={mine ? accent : undefined} />
        ) : (
          <ClipFrame url={frameUrl} rounded="rounded-full" className="size-14" />
        )}
        <div className="min-w-0 flex-1">
          <span className="type-hero block truncate text-[30px] uppercase">{title}</span>
          {(people || mine) && (
            <p className="flex min-w-0 items-center gap-2 text-[15px] font-semibold text-foreground">
              {people && <span className="truncate">{people}</span>}
              {mine && (
                <span
                  className="inline-flex shrink-0 items-center rounded-full px-1.5 py-px text-[11px] font-bold tracking-wide uppercase"
                  style={{ background: accent, color: "var(--background)" }}
                >
                  {w.you}
                </span>
              )}
            </p>
          )}
          <p className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-callout text-muted-foreground nums">
            {[when?.period, when?.clock].some(Boolean) && (
              <>
                <span>{[when?.period, when?.clock].filter(Boolean).join(" · ")}</span>
                <span aria-hidden>·</span>
              </>
            )}
            {score && (
              <>
                <span>
                  <span className={score.scored === 1 ? "font-bold text-foreground" : undefined}>{score.home}</span>–
                  <span className={score.scored === 2 ? "font-bold text-foreground" : undefined}>{score.away}</span>
                </span>
                <span aria-hidden>·</span>
              </>
            )}
            <span>{w.position(position, total)}</span>
          </p>
        </div>
      </motion.div>
      {(canPrev || canNext) && <span className="sr-only">{w.swipeHint}</span>}
    </div>
  );
}
