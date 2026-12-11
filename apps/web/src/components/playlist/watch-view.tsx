"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Play } from "lucide-react";
import { drawingStep } from "@scoutable/shared/lib/clip-drawing";
import { personKey, playerName } from "@scoutable/shared/lib/events";
import { personKeyOf } from "@scoutable/shared/lib/custom-clip";
import { fetchPlayerPhotos, playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import { myPart, scoreAfter } from "@scoutable/shared/lib/watch-story";
import type { PlayByPlayEvent } from "@scoutable/shared/types/match";
import { clamp } from "@scoutable/shared/lib/motion-math";
import {
  NUDGE_FAR_SECONDS,
  NUDGE_SECONDS,
  nextShuttleRate,
  resolvePlayerKey,
} from "@scoutable/shared/lib/player-keys";
import {
  customWatchPeople,
  customWatchTitle,
  customWatchWhen,
  isMyWatchItem,
  watchFace,
  type VideoWatchItem,
  type WatchItem,
} from "@scoutable/shared/lib/watch-queue";
import { PlayerStage, type PlayerStageHandle } from "@/components/player/player-stage";
import { useMediaDuration, useMediaElement } from "@/components/player/use-media";
import { useStageFullscreen } from "@/components/player/use-stage-fullscreen";
import { CardImage } from "@/components/stats-card/card-image";
import { ClipCaption } from "@/components/player/clip-caption";
import { DrawingLayer } from "@/components/player/drawing-layer";
import { useClipEffects } from "@/components/player/use-clip-effects";
import { useAuth } from "@/components/auth-context";
import { useTeamColour } from "@/components/my-games/use-team-colour";
import { useMyLeaguePlayer } from "@/lib/use-my-league-player";
import { useHotkeys, useKeyScope } from "@/lib/key-scope";
import { useCopy } from "@/lib/i18n";
import { PLAYLISTS_COPY } from "@/lib/i18n/messages/playlists";
import { WATCH_COPY } from "@/lib/i18n/messages/watch";
import { createClient } from "@/lib/supabase/client";
import { springs } from "@/lib/motion";
import { useReducedMotionSafe } from "@/lib/motion";
import { PersonAvatar } from "@/components/person-avatar";
import { cn } from "@/lib/utils";
import { WatchClipRow, WatchCustomRow, WatchTextCardRow } from "./ClipRow";
import { CustomClipCard, PlayCard } from "./play-card";
import { StoryBar, type StorySegment } from "./story-bar";
import { WatchEnd } from "./watch-end";
import { useWatchQueue } from "./use-watch-queue";

const SPEED_KEY = "scoutable_watch_speed";

function readSpeed(): number {
  try {
    const v = Number(localStorage.getItem(SPEED_KEY));
    return v > 0 ? v : 1;
  } catch {
    return 1;
  }
}

/**
 * Watching a shared playlist: the player, what's playing (with the coach's
 * note right under the footage, where the eye already is), and the clip
 * list. Beside each other on a wide screen, where the player stays put
 * while the list scrolls; stacked on a phone, where the player sticks under
 * the navigation bar and the list scrolls beneath it. Stacked, the playing
 * row says what's playing and carries the note: a block between the two
 * would change height from clip to clip (and vanish for a text card),
 * moving the list under the reader's finger.
 */
const NO_DRAWINGS: never[] = [];
const MEDIA_BASE = process.env.NEXT_PUBLIC_R2_PUBLIC_URL ?? null;
/** useTeamColour's colour when the photo gives none: near-black, lost on a dark page, so the ink stands in. */
const UNREAD_JERSEY = "#1f2328";
const NO_SLOWS: never[] = [];

export function WatchView({
  title,
  items,
  matchTitleFor,
  isWatched,
  onWatched,
  progress,
  startKey,
  autoplay,
  onAutoplayStarted,
  emptyText,
  canScrub,
  coach = null,
}: {
  title: string;
  items: WatchItem[];
  /** The game a clip comes from, in multi-game playlists; undefined otherwise. */
  matchTitleFor: (matchId: string) => string | undefined;
  isWatched: (item: VideoWatchItem) => boolean;
  onWatched: (item: VideoWatchItem) => void;
  progress: { watched: number; total: number };
  /** Where Play and Resume start: the first clip not yet watched. */
  startKey: string | null;
  /** Opened with Resume: start playing straight away. */
  autoplay: boolean;
  onAutoplayStarted: () => void;
  emptyText: string;
  /** False for a player: no timeline to drag, and no seeking ahead (see canScrubPlaylist). */
  canScrub: boolean;
  /** Who shared the playlist: the voice of the notes. */
  coach?: { name: string; avatarUrl?: string | null } | null;
}) {
  const { element: video, ref: videoRef, attach: attachVideo } = useMediaElement<HTMLVideoElement>();
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const stageHandle = useRef<PlayerStageHandle | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotionSafe();
  const t = useCopy(PLAYLISTS_COPY);
  const [speed, setSpeedState] = useState(readSpeed);
  const duration = useMediaDuration(video);
  const fullscreen = useStageFullscreen(stage);
  // The signed-in player's own plays carry their team's colour; a coach's list stays neutral.
  const { user } = useAuth();
  const me = useMyLeaguePlayer(user?.id);
  const jersey = useTeamColour(playerPhotoUrl(MEDIA_BASE, me?.photoKey, "S1"));
  const myColour = me ? (jersey.hex === UNREAD_JERSEY ? "var(--foreground)" : jersey.hex) : undefined;
  // Mine: a play the player made, a coach's own clip they are in (its Who).
  const myId = me?.player.personId ?? null;
  const isMine = (item: WatchItem) => isMyWatchItem(item, myId);
  const w = useCopy(WATCH_COPY);

  // Every face's league portrait, read once per playlist: each play's player, each custom clip's first person,
  // and the player's own (the end card shows them on custom clips they are in).
  const [photos, setPhotos] = useState<Map<string, string>>(() => new Map());
  const actorIds = useMemo(
    () => [...new Set([...items.flatMap((i) => watchFace(i)?.key ?? []), ...(myId ? [myId] : [])])].sort().join(","),
    [items, myId],
  );
  useEffect(() => {
    if (!actorIds) return;
    let cancelled = false;
    fetchPlayerPhotos(createClient(), actorIds.split(",")).then((m) => {
      if (!cancelled) setPhotos(m);
    });
    return () => {
      cancelled = true;
    };
  }, [actorIds]);
  const photoOf = useCallback((key: string | null) => (key ? playerPhotoUrl(MEDIA_BASE, photos.get(key), "S1") : null), [photos]);
  const photoFor = useCallback((event: PlayByPlayEvent) => photoOf(personKey(event)), [photoOf]);
  /** A row's face: the play's player, a custom clip's first person; null when it names nobody. */
  const faceOf = useCallback(
    (item: WatchItem) => {
      const f = watchFace(item);
      return f ? { name: f.name, photoUrl: photoOf(f.key) } : null;
    },
    [photoOf],
  );
  /**
   * How a custom clip reads, in a play's places: its title where a play's kind goes (its name, else its key play's kind, else "Klipp"; never
   * its labels), who is in it where a play's player goes, and the period and clock on the line under it.
   */
  const customWords = (item: Extract<WatchItem, { kind: "custom" }>) => ({
    title: customWatchTitle(item, { clip: t.customClip, play: t.eventLabel }),
    people: customWatchPeople(item.clip),
    when: customWatchWhen(item.at, t.period),
    // The score its key play left, as that play's row says it.
    score: item.keyPlay ? scoreAfter(item.keyPlay) : null,
  });

  // The queue's filter: all clips, the player's own, or the ones with a coach's note.
  const [filter, setFilter] = useState<"all" | "mine" | "notes">("all");
  const mineItems = useMemo(() => items.filter((i) => isMyWatchItem(i, myId)), [items, myId]);
  const noteItems = useMemo(() => items.filter((i) => i.kind !== "text" && !!i.note), [items]);
  const shown = filter === "mine" ? mineItems : filter === "notes" ? noteItems : items;

  const setSpeed = useCallback((next: number) => {
    setSpeedState(next);
    try {
      localStorage.setItem(SPEED_KEY, String(next));
    } catch {
      // Remembering the speed is a convenience.
    }
  }, []);

  const q = useWatchQueue({ video, videoRef, items: shown, onWatched });
  // The playing footage: a play's clip or a coach's own.
  const activeClip = q.activeItem && q.activeItem.kind !== "text" ? q.activeItem : null;
  const activeCard = q.activeItem?.kind === "text" ? q.activeItem.card : null;
  // The coach's drawings freeze their frames and slow motion slows its stretch, in the clip file's time.
  const clipEffects = useClipEffects(
    video,
    { drawings: activeClip?.drawings ?? NO_DRAWINGS, slows: activeClip?.slowMotion ?? NO_SLOWS },
    speed,
    !!activeClip && !activeCard,
  );
  const cancelHold = clipEffects.cancel;

  const { playFrom } = q;
  const resume = useCallback(() => {
    if (shown.length === 0) return;
    playFrom(startKey && shown.some((i) => i.key === startKey) ? startKey : shown[0].key);
  }, [shown, startKey, playFrom]);

  // Opened with Resume: start once, on arrival (once the player exists).
  const startedRef = useRef(false);
  useEffect(() => {
    if (!autoplay || startedRef.current || !video || items.length === 0) return;
    startedRef.current = true;
    resume();
    onAutoplayStarted();
  }, [autoplay, video, items.length, resume, onAutoplayStarted]);

  const seek = useCallback(
    (t: number) => {
      const el = videoRef.current;
      if (!el || duration === null) return;
      // Without the timeline, back but never ahead: ahead is where a clip
      // counts as watched. Covers the arrow keys too.
      if (!canScrub && t > el.currentTime) return;
      cancelHold();
      el.currentTime = clamp(t, 0, Math.max(0, duration - 0.05));
    },
    [videoRef, duration, canScrub, cancelHold],
  );

  // The lock screen and Control Center scrub the playing video through the
  // media session: send that through the same rule.
  useEffect(() => {
    if (canScrub || typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["seekto", (d) => d.seekTime !== undefined && seek(d.seekTime)],
      ["seekforward", () => {}],
    ];
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // An action this browser doesn't know has nothing to guard.
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          session.setActionHandler(action, null);
        } catch {
          // As above.
        }
      }
    };
  }, [canScrub, seek]);

  useKeyScope("watch", true);
  useHotkeys("watch", (e) => {
    const action = resolvePlayerKey(e);
    if (!action) return;
    const nudge = (delta: number) => {
      if (!activeClip || !video) return;
      seek(video.currentTime + delta);
    };
    switch (action) {
      case "next":
      case "prev": {
        e.preventDefault();
        if (shown.length === 0) return;
        if (q.position < 0) q.playIndex(action === "next" ? 0 : shown.length - 1);
        else if (action === "next") q.next();
        else q.prev();
        return;
      }
      case "first":
      case "last":
        if (shown.length === 0) return;
        e.preventDefault();
        q.playIndex(action === "first" ? 0 : shown.length - 1);
        return;
      case "toggle-play":
        e.preventDefault();
        stageHandle.current?.togglePlay();
        return;
      case "replay":
        e.preventDefault();
        q.replay();
        return;
      case "nudge-back":
        e.preventDefault();
        nudge(-NUDGE_SECONDS);
        return;
      case "nudge-forward":
        e.preventDefault();
        nudge(NUDGE_SECONDS);
        return;
      case "nudge-back-far":
        e.preventDefault();
        nudge(-NUDGE_FAR_SECONDS);
        return;
      case "nudge-forward-far":
        e.preventDefault();
        nudge(NUDGE_FAR_SECONDS);
        return;
      case "shuttle-back":
        // Browsers have no reverse playback; stepping back is the honest version.
        e.preventDefault();
        nudge(-5);
        return;
      case "shuttle-pause":
        e.preventDefault();
        cancelHold();
        video?.pause();
        return;
      case "shuttle-forward":
        e.preventDefault();
        setSpeed(nextShuttleRate(speed));
        if (activeClip && video?.paused) video.play().catch(() => {});
        return;
      case "fullscreen":
        e.preventDefault();
        fullscreen.toggle();
        return;
      case "escape":
        if (fullscreen.active) {
          e.preventDefault();
          void fullscreen.exit();
        }
        return;
      default:
        return;
    }
  });

  // Keep the playing row in view as the queue advances.
  useEffect(() => {
    if (!q.activeKey) return;
    listRef.current
      ?.querySelector(`[data-row-key="${CSS.escape(q.activeKey)}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [q.activeKey, reduced]);

  // The story bar: one segment per clip in what's shown.
  const segments: StorySegment[] = shown.map((item) => ({
    key: item.key,
    watched: item.kind !== "text" ? isWatched(item) : false,
    mine: isMine(item),
    note: item.kind !== "text" && !!item.note,
  }));

  // "Next" slides in over the last seconds of a clip (YouTube's Up Next), unless the player chose to stay.
  const [nearEnd, setNearEnd] = useState(false);
  const nextItem = q.position >= 0 && q.position < shown.length - 1 ? shown[q.position + 1] : null;
  useEffect(() => {
    if (!video) return;
    const onTime = () => {
      const d = video.duration;
      setNearEnd(Number.isFinite(d) && d > 4 && d - video.currentTime < 2.5 && !video.paused);
    };
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("pause", onTime);
    return () => {
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("pause", onTime);
    };
  }, [video]);
  const showUpNext = nearEnd && !!activeClip && !!nextItem && !q.staying && q.isQueueActive;

  // Choosing a filter starts its first clip once the queue holds it.
  const [pendingStart, setPendingStart] = useState(false);
  useEffect(() => {
    if (!pendingStart) return;
    setPendingStart(false); // eslint-disable-line react-hooks/set-state-in-effect -- one-shot after the filter re-renders the queue
    if (shown.length > 0) q.playIndex(0);
  }, [pendingStart, shown, q]);
  const chooseFilter = (next: "all" | "mine" | "notes", start: boolean) => {
    if (next === filter && !start) return;
    q.stop();
    q.dismissFinished();
    setFilter(next);
    if (start) setPendingStart(true);
  };

  // Before anything plays, the card shows the clip that Play will start with.
  const idleIndex = q.activeItem ? -1 : Math.max(0, startKey ? shown.findIndex((i) => i.key === startKey) : 0);
  const idleItem = idleIndex >= 0 ? shown[idleIndex] : undefined;
  const cardClip = activeClip ?? (idleItem && idleItem.kind !== "text" ? idleItem : null);
  const cardIndex = activeClip ? q.position : idleIndex;

  const mineCount = mineItems.length;
  const notesCount = noteItems.length;
  const chip = (on: boolean) =>
    cn(
      "h-8 shrink-0 rounded-full px-3.5 text-[14px] font-medium outline-none transition-[background-color,color,transform] duration-100 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-selection nums",
      on ? "bg-foreground text-background" : "bg-fill-1 text-foreground hover:bg-fill-2",
    );

  return (
    <div className="@container/watch pb-[calc(var(--safe-bottom)+1.5rem)]">
      <div className="flex flex-col @min-[860px]/watch:flex-row @min-[860px]/watch:items-start @min-[860px]/watch:gap-6 @min-[860px]/watch:px-6 @min-[860px]/watch:pt-1">
        {/* The player and what's playing. Stacked, this box steps aside
            (display: contents) so the player's sticky range is the whole
            column, list included; side by side, it is the sticky column. */}
        <div className="contents @min-[860px]/watch:sticky @min-[860px]/watch:top-[calc(var(--page-bar-height)+0.25rem)] @min-[860px]/watch:flex @min-[860px]/watch:min-w-0 @min-[860px]/watch:flex-1 @min-[860px]/watch:flex-col @min-[860px]/watch:gap-3">
          {/* Stacked, the player sticks under the bar while the list scrolls
              beneath it, and stops short of the screen's height. */}
          <div
            className={cn(
              // Above the rows (their contents sit at z-10), under the toolbar.
              "sticky top-[var(--page-bar-height)] z-20 bg-black @min-[860px]/watch:static @min-[860px]/watch:bg-transparent",
              // The full-window layer lives inside this box: lift the box
              // above the toolbar and the list, or they paint over it.
              fullscreen.layer && "z-[60]",
            )}
          >
            <div className="mx-auto w-full max-w-[calc(55dvh*16/9)] @min-[860px]/watch:max-w-[calc((100dvh-var(--page-bar-height)-10rem)*16/9)]">
              <PlayerStage
                handleRef={stageHandle}
                attachVideo={attachVideo}
                video={video}
                videoRef={videoRef}
                stageRef={setStage}
                stage={stage}
                src={q.src}
                duration={activeClip ? duration : null}
                onSeek={seek}
                hold={{ active: !!clipEffects.holding, cancel: clipEffects.cancel }}
                drawings={activeClip?.drawings}
                slows={activeClip?.slowMotion}
                canScrub={canScrub}
                fullscreen={fullscreen}
                title={title}
                position={q.position >= 0 ? { index: q.position, total: shown.length } : null}
                transport={{
                  canPrev: q.canPrev,
                  canNext: q.canNext,
                  isQueueActive: q.isQueueActive,
                  onPrev: q.prev,
                  onNext: q.next,
                  onReplay: q.replay,
                  onStop: q.stop,
                  onPlayAll: resume,
                }}
                speed={speed}
                onSpeedChange={setSpeed}
                playback={activeCard ? { paused: q.cardPaused, toggle: q.toggleCard } : undefined}
                className="@min-[860px]/watch:rounded-lg"
              >
                {activeCard && (
                  <div
                    className="absolute inset-0 z-10 flex items-center justify-center bg-black"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {/* A stats card is drawn as it exports; a text card (or a spec this build can't read) is its line. */}
                    {activeCard.card ? (
                      <CardImage source={activeCard} aspect="16:9" className="size-full" />
                    ) : (
                      <p className="px-8 text-center text-2xl font-semibold text-white sm:text-4xl">{activeCard.text}</p>
                    )}
                  </div>
                )}
                {clipEffects.shown && !activeCard && (
                  <DrawingLayer key={clipEffects.shown.id} shapes={clipEffects.shown.shapes} step={drawingStep(clipEffects.shown)} />
                )}
                {/* The coach's note sits under the play card; in full screen it stays on the footage. */}
                {fullscreen.active && activeClip?.note && !activeCard && <ClipCaption key={activeClip.key} text={activeClip.note} />}
                {shown.length > 1 && (
                  <div className="pointer-events-none absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/45 to-transparent px-2.5 pt-2 pb-5">
                    <StoryBar segments={segments} activeKey={q.activeKey} video={video} colour={myColour === "var(--foreground)" ? "#ffffff" : myColour} />
                  </div>
                )}
                <AnimatePresence>
                  {showUpNext && nextItem && (
                    <motion.div
                      key="up-next"
                      initial={reduced ? { opacity: 0 } : { opacity: 0, x: 24 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={reduced ? { opacity: 0 } : { opacity: 0, x: 24 }}
                      transition={springs.standard}
                      onClick={(e) => e.stopPropagation()}
                      className="dark absolute top-6 right-2.5 z-30 flex max-w-[70%] items-center gap-2 rounded-[12px] bg-black/65 py-1.5 pr-1.5 pl-3 text-white shadow-menu ring-1 ring-white/10 backdrop-blur-xl"
                    >
                      <span className="min-w-0 text-[13px] leading-tight">
                        <span className="block text-white/60">{w.upNext}</span>
                        <span className="block truncate font-semibold">
                          {nextItem.kind === "clip"
                            ? `${t.eventLabel(nextItem.event)} · ${playerName(nextItem.event)}`
                            : nextItem.kind === "custom"
                              ? [customWords(nextItem).title, customWords(nextItem).people].filter(Boolean).join(" · ")
                              : nextItem.card.text || t.textCard}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={q.stay}
                        className="shrink-0 rounded-[8px] bg-white/15 px-2.5 py-1.5 text-[13px] font-semibold outline-none hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white/60"
                      >
                        {w.stay}
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
                <AnimatePresence>
                  {q.finished && (
                    <WatchEnd
                      key="end"
                      total={shown.length}
                      mine={(filter === "mine" ? [] : mineItems).flatMap((i) =>
                        i.kind === "clip"
                          ? [{ key: i.key, name: playerName(i.event), photoUrl: photoFor(i.event) }]
                          : i.kind === "custom"
                            ? // The player's own face: they are in it, not always first.
                              [{ key: i.key, name: i.clip.players.find((p) => personKeyOf(p) === myId)?.name ?? "", photoUrl: photoOf(myId) }]
                            : [],
                      )}
                      colour={myColour === "var(--foreground)" ? undefined : myColour}
                      onRewatchMine={() => chooseFilter("mine", true)}
                      onRestart={() => {
                        q.dismissFinished();
                        q.playIndex(0);
                      }}
                      onClose={q.dismissFinished}
                    />
                  )}
                </AnimatePresence>
                {/* Narrow, the controls' own centre button plays instead. */}
                {!q.isQueueActive && q.src === null && shown.length > 0 && !q.finished && (
                  <div className="absolute inset-0 z-30 flex items-center justify-center @max-[559px]/stage:hidden">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        resume();
                      }}
                      className="dark flex items-center gap-2 rounded-full bg-black/55 px-5 py-2.5 text-sm font-medium text-white shadow-menu ring-1 ring-white/15 backdrop-blur-xl transition-[background-color,transform] duration-100 hover:bg-black/70 active:scale-[0.97] pointer-coarse:px-6 pointer-coarse:py-3"
                    >
                      <Play className="size-4 fill-current" />
                      {progress.watched > 0 && progress.watched < progress.total ? t.resume : t.play}
                    </button>
                  </div>
                )}
              </PlayerStage>
            </div>
            {/* What's playing: the play card, and the coach's note as their voice. */}
            {(cardClip || activeCard) && (
              <div className="bg-background @min-[860px]/watch:bg-transparent">
                {cardClip?.kind === "custom" && (
                  <CustomClipCard
                    clipKey={cardClip.key}
                    {...customWords(cardClip)}
                    face={faceOf(cardClip)}
                    frameUrl={cardClip.r2Url}
                    mine={isMine(cardClip)}
                    colour={myColour}
                    position={cardIndex + 1}
                    total={shown.length}
                    canPrev={q.canPrev}
                    canNext={q.canNext}
                    onPrev={q.prev}
                    onNext={q.next}
                  />
                )}
                {cardClip?.kind === "clip" && (
                  <PlayCard
                    event={cardClip.event}
                    photoUrl={photoFor(cardClip.event)}
                    part={myPart(cardClip.event, me?.player.personId)}
                    colour={myColour}
                    position={cardIndex + 1}
                    total={shown.length}
                    canPrev={q.canPrev}
                    canNext={q.canNext}
                    onPrev={q.prev}
                    onNext={q.next}
                  />
                )}
                {activeClip?.note && (
                  <div className="flex items-start gap-2.5 px-4 pb-3">
                    {coach ? <PersonAvatar name={coach.name} url={coach.avatarUrl ?? null} className="size-7" /> : null}
                    <motion.p
                      key={activeClip.key}
                      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={springs.standard}
                      className="min-w-0 flex-1 rounded-[16px] rounded-tl-[6px] bg-fill-2 px-3.5 py-2.5 text-[15px] leading-snug text-foreground"
                    >
                      <span className="block text-caption font-semibold text-muted-foreground">{coach?.name ?? w.coach}</span>
                      {activeClip.note}
                    </motion.p>
                  </div>
                )}
              </div>
            )}
          </div>

        </div>

        {/* The list */}
        <div className="flex flex-col @min-[860px]/watch:w-[340px] @min-[860px]/watch:shrink-0">
          <div className="flex items-center gap-2 px-4 pt-3 pb-2 sm:px-6 @min-[860px]/watch:px-3 @min-[860px]/watch:pt-0">
            {(mineCount > 0 || notesCount > 0) && (
              <div className="-mx-1 flex min-w-0 gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist">
                <button type="button" role="tab" aria-selected={filter === "all"} className={chip(filter === "all")} onClick={() => chooseFilter("all", false)}>
                  {w.filterAll(items.length)}
                </button>
                {mineCount > 0 && (
                  <button type="button" role="tab" aria-selected={filter === "mine"} className={chip(filter === "mine")} onClick={() => chooseFilter("mine", false)}>
                    {w.filterMine(mineCount)}
                  </button>
                )}
                {notesCount > 0 && (
                  <button type="button" role="tab" aria-selected={filter === "notes"} className={chip(filter === "notes")} onClick={() => chooseFilter("notes", false)}>
                    {w.filterNotes(notesCount)}
                  </button>
                )}
              </div>
            )}
            {progress.total > 0 && (
              <span className="ml-auto shrink-0 text-subheadline text-muted-foreground nums">{t.watchedOf(progress.watched, progress.total)}</span>
            )}
          </div>
          <div ref={listRef} className="flex flex-col sm:px-2 @min-[860px]/watch:px-0">
            {shown.length === 0 ? (
              <p className="px-4 py-8 text-center text-callout text-muted-foreground">{emptyText}</p>
            ) : (
              shown.map((item) =>
                item.kind === "text" ? (
                  <WatchTextCardRow
                    key={item.key}
                    rowKey={item.key}
                    card={item.card}
                    active={q.activeKey === item.key}
                    onPlay={() => q.playFrom(item.key)}
                  />
                ) : item.kind === "custom" ? (
                  <WatchCustomRow
                    key={item.key}
                    rowKey={item.key}
                    {...customWords(item)}
                    face={faceOf(item)}
                    frameUrl={item.r2Url}
                    matchTitle={matchTitleFor(item.matchId)}
                    note={item.note}
                    drawings={item.drawings?.length ?? 0}
                    watched={isWatched(item)}
                    active={q.activeKey === item.key}
                    mine={isMine(item) ? myColour : undefined}
                    onPlay={() => q.playFrom(item.key)}
                  />
                ) : (
                  <WatchClipRow
                    key={item.key}
                    rowKey={item.key}
                    event={item.event}
                    matchTitle={matchTitleFor(item.matchId)}
                    note={item.note}
                    drawings={item.drawings?.length ?? 0}
                    watched={isWatched(item)}
                    active={q.activeKey === item.key}
                    mine={isMine(item) ? myColour : undefined}
                    photoUrl={photoFor(item.event)}
                    onPlay={() => q.playFrom(item.key)}
                  />
                ),
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
