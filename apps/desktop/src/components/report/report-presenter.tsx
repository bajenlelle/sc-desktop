/**
 * The report's presentation mode (docs/scouting-reports.md, "The desktop"): the report's clips played one after
 * another in the window's full screen, a section at a time (▶ on a section, or a playing tile's full screen,
 * from that clip on) or the whole report (Play report), the way a coach shows them to the team. The order is
 * packages/shared/lib/report-presenter.ts; this is the stage, the keys and the strip.
 *
 * - One video element for the whole presentation (usePersistentVideo) on the editor's stage (PlayerStage): a
 *   clip of the game's own video plays its window and moves on at its end, an uploaded copy plays to its end.
 *   What plays is the tile's (reportClipSource, reportCustomClipSource), and so are the drawings and slow
 *   motion (useClipEffects, DrawingLayer) and the note on the picture (ClipCaption; N hides it, per machine).
 * - The top bar comes and goes with the controls: the section, "3 of 12", the strip's button and ✕.
 * - The strip under the picture lists the section's clips (folded away per machine), and says which were
 *   passed over for having nothing to play.
 * - A new section says its name over the picture for 2 s while it plays on; a section's end shows its end card:
 *   "Next: #4 Berg" and Done.
 * - Keys: Space or K, ← →, ⇧← ⇧→, N, M, R, Esc (never [ or ], which need AltGr on Nordic keyboards).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { PanelBottomClose, PanelBottomOpen, Play, X } from "lucide-react";
import { PlayerStage, type PlayerStageHandle } from "@/components/editor/player-stage";
import { usePersistentVideo } from "@/components/editor/use-persistent-video";
import { ClipCaption } from "@/components/player/clip-caption";
import { DrawingLayer } from "@/components/player/drawing-layer";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHotkeys, useKeyScope, useSpaceToPlay } from "@/lib/key-scope";
import { useReducedMotionSafe } from "@/lib/motion";
import { togglePlayerMuted } from "@/lib/player-sound";
import { useReportFrame } from "@/lib/report-frames";
import { useVideoSrc } from "@/lib/stream";
import { useClipEffects } from "@/lib/use-clip-effects";
import { usePlayerFullscreen } from "@/lib/use-player-fullscreen";
import { cn } from "@/lib/utils";
import { drawingStep } from "@scoutable/shared/lib/clip-drawing";
import type { ReportClipEffects, ReportClipSource, ReportFrameRequest } from "@scoutable/shared/lib/report-clip-source";
import {
  nextPlayableSection,
  presenterCanGoBack,
  presenterCanGoOn,
  presenterJump,
  presenterNext,
  presenterPosition,
  presenterPrevious,
  presenterStart,
  skippedClips,
  type PresenterScope,
  type PresenterSection,
  type PresenterSpot,
} from "@scoutable/shared/lib/report-presenter";

/** One clip as the presentation plays it. */
export interface PresenterEntry {
  key: string;
  source: ReportClipSource;
  /** Drawings and slow motion, in the time of what `source` plays. */
  effects: ReportClipEffects;
  note: string;
  /** The play ("Layup made") or the coach's name for their clip; and when ("Q2 · 4:31"). */
  title: string;
  when: string;
  frame: ReportFrameRequest | null;
}

export interface PresenterSectionView {
  id: string;
  /** "#4 Erik Berg", "Keys". */
  title: string;
  entries: PresenterEntry[];
}

/** Where the presentation starts: the section, and a tile's clip and where it stood. */
export interface PresenterStart {
  sectionId: string;
  clipKey: string | null;
  at: number | null;
}

const NOTES_KEY = "scoutable_presenter_notes";
const STRIP_KEY = "scoutable_presenter_strip";
const BANNER_MS = 2000;
const HINT_MS = 1200;
/** A local clip's end is met this close: a frame loop watches it, the end can fall between two looks. */
const END_EPSILON = 0.02;
const NO_EFFECTS: ReportClipEffects = { drawings: [], slows: [] };

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    // Remembering it is a convenience.
  }
}

/** Why a section's clips were passed over, in one line. */
function skippedLine(entries: readonly PresenterEntry[]): string | null {
  const reasons = entries.flatMap((e) => (e.source.kind === "none" ? [e.source.reason] : []));
  if (reasons.length === 0) return null;
  const n = reasons.length;
  const count = n === 1 ? "1 clip skipped" : `${n} clips skipped`;
  if (reasons.every((r) => r === "no_video")) return `${count}: the game’s video isn’t on this computer`;
  if (reasons.every((r) => r === "no_sync")) return `${count}: the game isn’t synced to its video yet`;
  return `${count}: nothing to play them from on this computer`;
}

export function ReportPresenter({
  sections,
  scope,
  start,
  announceStart,
  onClose,
}: {
  /** The sections presented, in reading order (presenterSections over the report's). */
  sections: PresenterSectionView[];
  scope: PresenterScope;
  start: PresenterStart;
  /** Say the first section's name over the picture (not when a tile went full screen: the coach knows where they are). */
  announceStart: boolean;
  /** Leaving: the clip the presentation was on (on an end card, the section's last), for the report to show. */
  onClose: (lastKey: string | null) => void;
}) {
  const video = usePersistentVideo();
  const stageRef = useRef<PlayerStageHandle | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotionSafe();
  const playerFs = usePlayerFullscreen();
  const [speed, setSpeed] = useState(1);
  const [notes, setNotes] = useState(() => readFlag(NOTES_KEY, true));
  const [strip, setStrip] = useState(() => readFlag(STRIP_KEY, true));
  const [duration, setDuration] = useState<number | null>(null);

  // The order works on plain sections; a clip with nothing to play is passed over.
  const order = useMemo(
    (): PresenterSection[] => sections.map((s) => ({ id: s.id, clips: s.entries.map((e) => ({ key: e.key, playable: e.source.kind !== "none" })) })),
    [sections],
  );

  // Where the presentation is, by key, so an edit elsewhere that moves things can't land it on another clip.
  const [at, setAt] = useState<{ sectionId: string; clipKey: string | null }>(() => {
    const spot = presenterStart(order, scope, start.sectionId, start.clipKey);
    return spot ? toKeys(order, spot) : { sectionId: start.sectionId, clipKey: null };
  });
  // Goes up with every clip started, the same clip again included (Replay, ← at the first clip).
  const [run, setRun] = useState(0);
  const startAt = useRef<number | null>(start.at);

  const sectionIndex = sections.findIndex((s) => s.id === at.sectionId);
  const section = sectionIndex >= 0 ? sections[sectionIndex] : null;
  const clipIndex = section && at.clipKey !== null ? section.entries.findIndex((e) => e.key === at.clipKey) : null;
  const spot: PresenterSpot | null = section && clipIndex !== -1 ? { section: sectionIndex, clip: clipIndex } : null;
  const entry = section && clipIndex !== null && clipIndex >= 0 ? section.entries[clipIndex] : null;
  const onEndCard = !!spot && spot.clip === null;

  const lastKeyOf = useCallback((): string | null => {
    if (!section) return null;
    if (entry) return entry.key;
    return [...section.entries].reverse().find((e) => e.source.kind !== "none")?.key ?? section.entries[section.entries.length - 1]?.key ?? null;
  }, [section, entry]);
  const close = useCallback(() => onClose(lastKeyOf()), [onClose, lastKeyOf]);
  const closeRef = useRef(close);
  closeRef.current = close;

  // The report changed under the presentation (another window, an undo) and its clip or section went.
  useEffect(() => {
    if (!spot) closeRef.current();
  }, [spot === null]);

  const go = useCallback(
    (next: PresenterSpot | null) => {
      if (!next) return;
      setAt(toKeys(order, next));
      setRun((n) => n + 1);
      if (next.clip === null) video.pause();
    },
    [order, video],
  );

  // ---------------------------------------------------------------------------
  // Full screen: the window's own, entered on opening and left on leaving. The OS leaving it (the green button,
  // Mission Control) leaves the presentation too.
  // ---------------------------------------------------------------------------

  const fs = useRef(playerFs);
  fs.current = playerFs;
  useEffect(() => {
    void fs.current.enter();
    return () => void fs.current.exit();
  }, []);
  const wasFull = useRef(false);
  useEffect(() => {
    if (playerFs.active) wasFull.current = true;
    else if (wasFull.current) closeRef.current();
  }, [playerFs.active]);

  // The keyboard is the presentation's from the start: the tile or button that opened it is behind it now.
  useLayoutEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  // ---------------------------------------------------------------------------
  // What plays
  // ---------------------------------------------------------------------------

  const source = entry?.source ?? null;
  const ownSrc = useVideoSrc(source?.kind === "local" ? source.path : null);
  const src = source?.kind === "local" ? ownSrc : source?.kind === "shared" ? source.url : null;
  const window_ = source?.kind === "local" ? { start: source.start, end: source.end } : duration !== null ? { start: 0, end: duration } : null;
  const effects = entry?.effects ?? NO_EFFECTS;
  const fx = useClipEffects(video, effects, speed, !!entry);

  useEffect(() => {
    const update = () => setDuration(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null);
    video.addEventListener("loadedmetadata", update);
    video.addEventListener("durationchange", update);
    return () => {
      video.removeEventListener("loadedmetadata", update);
      video.removeEventListener("durationchange", update);
    };
  }, [video]);

  // Each clip starts at its window's start (a tile's clip where the tile stood), and plays.
  const finished = useRef<number | null>(null);
  useEffect(() => {
    if (!entry || !src || !source || source.kind === "none") return;
    finished.current = null;
    fx.cancel();
    const from = (() => {
      const lo = source.kind === "local" ? source.start : 0;
      const hi = source.kind === "local" ? source.end : Number.isFinite(video.duration) ? video.duration : Infinity;
      const t = startAt.current;
      startAt.current = null;
      return t !== null && t >= lo && t < hi - 0.25 ? t : lo;
    })();
    const begin = () => {
      video.currentTime = from;
      video.play().catch(() => {});
    };
    // PlayerStage, a child, has handed the element a new source by now; one it already had is ready at once.
    if (video.getAttribute("src") === src && video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      begin();
      return;
    }
    video.addEventListener("loadedmetadata", begin, { once: true });
    return () => video.removeEventListener("loadedmetadata", begin);
    // A clip is started once per run; its entry's other fields don't restart it.
  }, [run, src, entry?.key]);

  // A clip's end moves the presentation on: the window's end on the game's own video, the file's end on a copy.
  const orderRef = useRef(order);
  orderRef.current = order;
  const spotRef = useRef(spot);
  spotRef.current = spot;
  useEffect(() => {
    if (!entry || !source || source.kind === "none") return;
    const finish = () => {
      if (finished.current === run) return;
      finished.current = run;
      const here = spotRef.current;
      if (here) go(presenterNext(orderRef.current, here, scope));
    };
    let frame = 0;
    const end = source.kind === "local" ? source.end : null;
    const watch = () => {
      frame = requestAnimationFrame(watch);
      if (end !== null && !video.paused && !video.seeking && video.currentTime >= end - END_EPSILON) finish();
    };
    if (end !== null) frame = requestAnimationFrame(watch);
    video.addEventListener("ended", finish);
    return () => {
      cancelAnimationFrame(frame);
      video.removeEventListener("ended", finish);
    };
  }, [run, entry?.key, source?.kind, go, scope, video]);

  // ---------------------------------------------------------------------------
  // Moving through the clips
  // ---------------------------------------------------------------------------

  const next = useCallback(() => spot && go(presenterNext(order, spot, scope)), [spot, order, scope, go]);
  const previous = useCallback(() => spot && go(presenterPrevious(order, spot, scope)), [spot, order, scope, go]);
  const jump = useCallback((direction: 1 | -1) => spot && go(presenterJump(order, spot, direction)), [spot, order, go]);
  const replay = useCallback(() => {
    if (entry) setRun((n) => n + 1);
  }, [entry]);
  const nextSection = spot ? nextPlayableSection(order, spot.section) : null;

  // A new section says its name over the picture, and it plays on.
  const [banner, setBanner] = useState<{ id: number; text: string; small: boolean } | null>(null);
  const showBanner = useCallback((text: string, small: boolean) => {
    setBanner({ id: Date.now(), text, small });
  }, []);
  // Each banner takes itself away: the timer belongs to the banner shown, so a remount (StrictMode's double
  // effects in dev) or a newer banner can't leave an old one on the picture.
  useEffect(() => {
    if (!banner) return;
    const timer = window.setTimeout(() => setBanner(null), banner.small ? HINT_MS : BANNER_MS);
    return () => window.clearTimeout(timer);
  }, [banner]);
  const shownSection = useRef<string | null>(announceStart ? null : at.sectionId);
  useEffect(() => {
    if (!section || !entry || shownSection.current === section.id) return;
    shownSection.current = section.id;
    showBanner(section.title, false);
  }, [section?.id, entry?.key]);

  const toggleNotes = useCallback(() => {
    setNotes((on) => {
      writeFlag(NOTES_KEY, !on);
      showBanner(on ? "Notes hidden" : "Notes shown", true);
      return !on;
    });
  }, [showBanner]);

  const toggleStrip = useCallback(() => {
    setStrip((on) => {
      writeFlag(STRIP_KEY, !on);
      return !on;
    });
  }, []);

  // ---------------------------------------------------------------------------
  // Keys: the presentation's alone while it is open
  // ---------------------------------------------------------------------------

  useKeyScope("presenter", true, rootRef);
  useSpaceToPlay("presenter", () => {
    if (onEndCard) {
      if (nextSection !== null) jump(1);
      return;
    }
    stageRef.current?.togglePlay();
  });
  useHotkeys("presenter", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.code) {
      case "KeyK":
        e.preventDefault();
        if (!onEndCard) stageRef.current?.togglePlay();
        return;
      case "ArrowRight":
        e.preventDefault();
        if (e.shiftKey) jump(1);
        else next();
        return;
      case "ArrowLeft":
        e.preventDefault();
        if (e.shiftKey) jump(-1);
        else previous();
        return;
      case "Enter":
      case "NumpadEnter":
        // On the end card, Return is its Next; elsewhere a focused control keeps it.
        if (onEndCard && nextSection !== null && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault();
          jump(1);
        }
        return;
      case "KeyN":
        if (e.shiftKey) return;
        e.preventDefault();
        toggleNotes();
        return;
      case "KeyM":
        if (e.shiftKey) return;
        e.preventDefault();
        togglePlayerMuted({ announce: true });
        return;
      case "KeyR":
        if (e.shiftKey) return;
        e.preventDefault();
        replay();
        return;
      case "Escape":
        e.preventDefault();
        close();
        return;
      default:
        return;
    }
  });

  // ⌘⇧F (View › Enter Full Screen Player) leaves, as Esc does.
  useEffect(() => {
    const onToggle = () => closeRef.current();
    window.addEventListener("player-fullscreen-toggle", onToggle);
    return () => window.removeEventListener("player-fullscreen-toggle", onToggle);
  }, []);

  if (!section || !spot) return null;
  const position = presenterPosition(order[spot.section], spot.clip);
  const skipped = skippedClips(order[spot.section]) > 0 ? skippedLine(section.entries) : null;
  const playableCount = order[spot.section].clips.filter((c) => c.playable).length;

  const topBar = (
    <>
      <span className="truncate text-sm font-medium text-white">{section.title}</span>
      {position && (
        <span className="shrink-0 text-xs nums text-white/70">
          {position.index + 1} of {position.total}
        </span>
      )}
      <div className="flex-1" />
      <TopButton label={strip ? "Hide clips" : "Show clips"} onClick={toggleStrip}>
        {strip ? <PanelBottomClose /> : <PanelBottomOpen />}
      </TopButton>
      <TopButton label="Close" shortcut="Esc" onClick={close}>
        <X />
      </TopButton>
    </>
  );

  return createPortal(
    <div
      ref={rootRef}
      tabIndex={-1}
      data-report-presenter
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${section.title}`}
      className="dark fixed inset-0 z-50 flex flex-col bg-black text-white outline-none"
    >
      <div className="relative min-h-0 flex-1">
        <PlayerStage
          handleRef={stageRef}
          video={video}
          src={src}
          fullscreen
          onToggleFullscreen={close}
          topBar={topBar}
          clipWindow={entry && window_ ? window_ : null}
          onSeek={(t) => {
            fx.cancel();
            if (window_) video.currentTime = Math.min(Math.max(t, window_.start), window_.end);
          }}
          hold={{ active: !!fx.holding, cancel: fx.cancel }}
          drawings={effects.drawings.map((d) => ({ id: d.id, t: d.at, hold: d.hold }))}
          slows={effects.slows.map((s) => ({ id: s.id, t: s.at, length: s.length, rate: s.rate }))}
          transport={{
            canPrev: presenterCanGoBack(order, spot, scope),
            canNext: presenterCanGoOn(order, spot, scope),
            isQueueActive: true,
            hideStop: true,
            keys: { prev: "←", next: "→" },
            onPrev: previous,
            onNext: next,
            onReplay: replay,
            onStop: close,
          }}
          speed={speed}
          onSpeedChange={setSpeed}
          hideChrome={onEndCard}
          interactive={!onEndCard}
        >
          {fx.shown && entry && <DrawingLayer key={fx.shown.id} shapes={fx.shown.shapes} step={drawingStep(fx.shown)} />}
          {notes && entry?.note && <ClipCaption key={entry.key} text={entry.note} />}
          <AnimatePresence>
            {banner && !onEndCard && (
              <motion.div
                key={banner.id}
                aria-hidden
                initial={{ opacity: 0, scale: reduced ? 1 : 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: reduced ? 1 : 0.98 }}
                transition={{ duration: 0.25, ease: "easeOut" }}
                className="pointer-events-none absolute inset-0 z-[17] flex items-center justify-center"
              >
                <span
                  className={cn(
                    "max-w-[80%] truncate rounded-2xl bg-black/55 text-white shadow-menu ring-1 ring-white/10 backdrop-blur-xl",
                    banner.small ? "px-4 py-2 text-callout font-medium" : "px-7 py-4 text-title-1 font-semibold tracking-tight",
                  )}
                >
                  {banner.text}
                </span>
              </motion.div>
            )}
          </AnimatePresence>
          {/* One live region says what the banner shows: the section, or notes on and off. */}
          <span role="status" className="sr-only">
            {banner && !onEndCard ? banner.text : ""}
          </span>
          {onEndCard && (
            <EndCard
              title={section.title}
              last={nextSection === null}
              empty={playableCount === 0}
              next={nextSection !== null ? sections[nextSection].title : null}
              onNext={() => jump(1)}
              onDone={close}
              onReplay={playableCount > 0 ? previous : undefined}
            />
          )}
        </PlayerStage>
      </div>

      {strip && (
        <ClipStrip
          section={section}
          playable={order[spot.section].clips}
          current={entry?.key ?? null}
          skipped={skipped}
          reduced={reduced}
          onPick={(clip) => go({ section: spot.section, clip })}
        />
      )}
    </div>,
    document.body,
  );
}

function toKeys(order: readonly PresenterSection[], spot: PresenterSpot): { sectionId: string; clipKey: string | null } {
  const s = order[spot.section];
  return { sectionId: s.id, clipKey: spot.clip === null ? null : s.clips[spot.clip].key };
}

/** A round control in the top bar, white on the footage. */
function TopButton({ label, shortcut, onClick, children }: { label: string; shortcut?: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={onClick}
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-black/40 text-white ring-1 ring-white/20 outline-none transition-[background-color,transform] duration-100 hover:bg-black/60 active:scale-95 focus-visible:ring-2 focus-visible:ring-white/70 [&_svg]:size-4"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {label}
        {shortcut && <span className="ml-1.5 text-muted-foreground">{shortcut}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * A section's end: what comes next and Done, over the last frame. Next takes the keyboard (Return, Space, →),
 * so going on through a meeting is one key.
 */
function EndCard({
  title,
  last,
  empty,
  next,
  onNext,
  onDone,
  onReplay,
}: {
  title: string;
  /** No section after this one: the end of the report. */
  last: boolean;
  /** Nothing in the section can play on this computer. */
  empty: boolean;
  next: string | null;
  onNext: () => void;
  onDone: () => void;
  /** Back to the section's last clip (←). */
  onReplay?: () => void;
}) {
  const nextRef = useRef<HTMLButtonElement | null>(null);
  const doneRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    (nextRef.current ?? doneRef.current)?.focus({ preventScroll: true });
  }, [next]);
  const stop = { onClick: (e: MouseEvent) => e.stopPropagation(), onDoubleClick: (e: MouseEvent) => e.stopPropagation() };
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      {...stop}
      className="absolute inset-0 z-[18] flex items-center justify-center bg-black/65 p-8 backdrop-blur-sm"
    >
      <div role="group" aria-label="End of section" className="flex max-w-xl flex-col items-center gap-6 text-center">
        <div className="flex flex-col gap-1.5">
          <p className="text-callout text-white/60">{empty ? title : last ? "End of the report" : `End of ${title}`}</p>
          {empty && <p className="text-title-3 text-white [text-wrap:balance]">Nothing in this section can play on this computer.</p>}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {next && (
            <button
              ref={nextRef}
              type="button"
              onClick={onNext}
              className="flex h-11 max-w-[28rem] items-center gap-2 rounded-full bg-white px-5 text-body font-semibold text-black outline-none transition-[background-color,transform] duration-100 hover:bg-white/90 active:scale-[0.97] focus-visible:ring-4 focus-visible:ring-white/40"
            >
              <span className="truncate">Next: {next}</span>
              <Play className="size-4 shrink-0 fill-current" aria-hidden />
            </button>
          )}
          <button
            ref={doneRef}
            type="button"
            onClick={onDone}
            className="flex h-11 items-center rounded-full bg-white/15 px-5 text-body font-medium text-white ring-1 ring-white/20 outline-none transition-[background-color,transform] duration-100 hover:bg-white/25 active:scale-[0.97] focus-visible:ring-4 focus-visible:ring-white/40"
          >
            Done
          </button>
        </div>
        {onReplay && (
          <button type="button" onClick={onReplay} className="text-callout text-white/60 outline-none hover:text-white focus-visible:underline">
            Watch the last clip again
          </button>
        )}
      </div>
    </motion.div>
  );
}

/**
 * The section's clips under the picture, as a film strip: the one playing lit, any passed over dimmed, and why
 * in the strip's line. A click plays that clip.
 */
function ClipStrip({
  section,
  playable,
  current,
  skipped,
  reduced,
  onPick,
}: {
  section: PresenterSectionView;
  playable: PresenterSection["clips"];
  current: string | null;
  skipped: string | null;
  reduced: boolean;
  onPick: (clip: number) => void;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!current) return;
    listRef.current
      ?.querySelector(`[data-strip-key="${CSS.escape(current)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [current, reduced]);
  const count = section.entries.length;
  return (
    <div className="shrink-0 border-t border-white/10 bg-black">
      <div className="flex h-8 items-center gap-2 px-5 text-footnote text-white/60">
        <span className="truncate font-medium text-white/85">{section.title}</span>
        <span className="shrink-0 nums">{count === 1 ? "1 clip" : `${count} clips`}</span>
        {skipped && (
          <span role="note" className="truncate">
            · {skipped}
          </span>
        )}
      </div>
      <div ref={listRef} role="list" aria-label="Clips in this section" className="flex gap-2 overflow-x-auto px-5 pb-3 [scrollbar-width:none]">
        {section.entries.map((e, i) => (
          <StripClip key={e.key} entry={e} index={i} playable={playable[i]?.playable ?? false} current={e.key === current} onPick={() => onPick(i)} />
        ))}
      </div>
    </div>
  );
}

function StripClip({ entry, index, playable, current, onPick }: { entry: PresenterEntry; index: number; playable: boolean; current: boolean; onPick: () => void }) {
  const still = useReportFrame(entry.frame, playable);
  return (
    <div role="listitem" data-strip-key={entry.key} className="shrink-0">
      <button
        type="button"
        disabled={!playable}
        aria-current={current || undefined}
        aria-label={`${index + 1}. ${entry.title}${entry.when ? `, ${entry.when}` : ""}${playable ? "" : ", skipped"}`}
        onClick={onPick}
        className={cn(
          "group/strip relative flex aspect-video w-36 flex-col justify-end overflow-hidden rounded-md bg-white/10 text-left outline-none transition-[opacity,box-shadow,transform] duration-150 focus-visible:ring-2 focus-visible:ring-white/70",
          current ? "ring-2 ring-white" : playable ? "opacity-70 hover:opacity-100 active:scale-[0.98]" : "opacity-30",
        )}
      >
        {still && <img src={still} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />}
        <span className="relative flex items-baseline gap-1.5 bg-gradient-to-t from-black/85 to-transparent px-2 pt-4 pb-1 text-caption text-white">
          <span className="shrink-0 nums text-white/70">{index + 1}</span>
          <span className="truncate font-medium">{playable ? entry.title : "Skipped"}</span>
        </span>
      </button>
    </div>
  );
}
