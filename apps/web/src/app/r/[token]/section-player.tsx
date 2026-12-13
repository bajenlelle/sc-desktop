"use client";

/**
 * Play all: a section's clips one after another in one player, as the phones
 * play them (reports/[id]/play). The player opens above the section's clips
 * when Play all is pressed, starting where the reader left off (the first clip
 * not watched yet; on the public page, the first), and stays put while the
 * clips change in it, so full screen carries from clip to clip. Previous and
 * next are in the transport (and ↑ ↓), the coach's note and drawings are on
 * the footage, and the clip playing is marked in the grid under it. A tile
 * pressed while the section plays jumps the queue there. At the end, a card:
 * play the section again, or go on to the next section with clips.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Play, RotateCcw, X } from "lucide-react";
import { drawingStep } from "@scoutable/shared/lib/clip-drawing";
import { NUDGE_FAR_SECONDS, NUDGE_SECONDS, resolvePlayerKey } from "@scoutable/shared/lib/player-keys";
import { firstUnwatchedClip, reportQueueClips, type ReportQueueClip } from "@scoutable/shared/lib/scouting-report-inbox";
import type { ReportClip } from "@scoutable/shared/lib/scouting-report";
import { AppProviders } from "@/components/providers";
import { ClipCaption } from "@/components/player/clip-caption";
import { DrawingLayer } from "@/components/player/drawing-layer";
import { PlayerStage, type PlayerStageHandle } from "@/components/player/player-stage";
import { useClipEffects } from "@/components/player/use-clip-effects";
import { useMediaDuration, useMediaElement } from "@/components/player/use-media";
import { useStageFullscreen } from "@/components/player/use-stage-fullscreen";
import { useWatchQueue } from "@/components/playlist/use-watch-queue";
import { Button } from "@/components/ui/button";
import { useCopy } from "@/lib/i18n";
import { PUBLIC_COPY } from "@/lib/i18n/messages/public";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useReportReading, useWatchedClips } from "./report-reading";
import {
  NO_DRAWINGS,
  NO_SLOWS,
  closeSection,
  playSection,
  setSectionClip,
  useActiveReportSection,
  useSectionStarter,
  useViewerSpeedState,
} from "./report-player";

/** The next section with clips, for the end card. */
export interface NextSection {
  id: string;
  label: string;
}

function clipWhen(clip: Pick<ReportClip, "period" | "clock">): string {
  return [clip.period, clip.clock.replace(/^0/, "")].filter(Boolean).join(" · ");
}

/**
 * Above a section's clips (two or more): how many, and Play all, quiet, like
 * the phones' button over the rail. The player opens right under it, and the
 * button closes it again.
 */
export function SectionPlayback(props: { sectionId: string; title: string; clips: ReportClip[]; mediaBase: string | null; next: NextSection | null }) {
  const t = useCopy(PUBLIC_COPY).report;
  const { sectionId, clips, mediaBase } = props;
  const playing = useActiveReportSection() === sectionId;
  if (!mediaBase || clips.length < 2) return null;
  return (
    <>
      <div className="report-screen-only -mb-2 flex items-center justify-between gap-3">
        <span className="text-callout text-muted-foreground nums">{t.clips(clips.length)}</span>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => (playing ? closeSection(sectionId) : playSection(sectionId, null))}
          aria-pressed={playing}
          className="shrink-0 rounded-full"
        >
          {playing ? <X /> : <Play className="fill-current" />}
          {playing ? t.closePlayer : t.playAll}
        </Button>
      </div>
      {playing && <SectionStage {...props} mediaBase={mediaBase} />}
    </>
  );
}

function SectionStage({
  sectionId,
  title,
  clips,
  mediaBase,
  next,
}: {
  sectionId: string;
  title: string;
  clips: ReportClip[];
  mediaBase: string;
  next: NextSection | null;
}) {
  const t = useCopy(PUBLIC_COPY).report;
  const reduced = useReducedMotionSafe();
  const reading = useReportReading();
  const watched = useWatchedClips();
  const items = useMemo(() => reportQueueClips({ blocks: clips }, mediaBase), [clips, mediaBase]);
  const { element: video, ref: videoRef, attach: attachVideo } = useMediaElement<HTMLVideoElement>();
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const stageHandle = useRef<PlayerStageHandle | null>(null);
  const fullscreen = useStageFullscreen(stage);
  const duration = useMediaDuration(video);
  const [speed, setSpeed] = useViewerSpeedState();

  const onWatched = useCallback((item: ReportQueueClip) => reading?.onWatched(item.clip.clipKey), [reading]);
  const queue = useWatchQueue<ReportQueueClip>({ video, videoRef, items, onWatched });
  const current = queue.activeItem ?? null;
  const shownClip = current?.clip ?? null;
  // At the end the queue stops; the card stands on the last clip's frame.
  const [lastClip, setLastClip] = useState<ReportClip | null>(null);
  if (shownClip && shownClip !== lastClip) setLastClip(shownClip);
  const clip = shownClip ?? lastClip;
  const clipId = clip?.id ?? null;
  useEffect(() => {
    setSectionClip(clipId);
  }, [clipId]);
  useEffect(() => () => setSectionClip(null), []);

  const effects = useClipEffects(
    video,
    { drawings: current?.drawings ?? NO_DRAWINGS, slows: current?.slowMotion ?? NO_SLOWS },
    speed,
    queue.isQueueActive,
  );
  const cancelHold = effects.cancel;

  // Pressed Play all (null: where the reader left off) or a tile in this section.
  useSectionStarter(sectionId, (clipId) => {
    queue.playFrom(clipId ?? firstUnwatchedClip(clips, watched) ?? items[0].key);
    const box = boxRef.current;
    if (!box) return;
    box.focus({ preventScroll: true });
    // Into view from its top (below the sticky bars: scroll-margin in report.css), unless it all shows already.
    const r = box.getBoundingClientRect();
    const covered = parseFloat(getComputedStyle(box).scrollMarginTop) || 0;
    if (r.top < covered || r.bottom > window.innerHeight) box.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
  });

  const seek = useCallback(
    (to: number) => {
      const el = videoRef.current;
      if (!el || duration === null) return;
      cancelHold();
      el.currentTime = Math.min(Math.max(to, 0), Math.max(0, duration - 0.05));
    },
    [videoRef, duration, cancelHold],
  );

  const close = useCallback(() => {
    if (fullscreen.active) void fullscreen.exit();
    closeSection(sectionId);
  }, [fullscreen, sectionId]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target.closest("[role=menu]")) return;
    if (target !== e.currentTarget && (e.key === " " || e.key === "Enter") && target.closest("button")) return;
    const run = (act: () => void) => {
      e.preventDefault();
      act();
    };
    const nudge = (s: number) => {
      const el = videoRef.current;
      if (el) seek(el.currentTime + s);
    };
    switch (resolvePlayerKey(e)) {
      case "toggle-play":
        return run(() => stageHandle.current?.togglePlay());
      case "shuttle-pause":
        return run(() => {
          cancelHold();
          videoRef.current?.pause();
        });
      case "replay":
        return run(queue.replay);
      case "next":
        return run(queue.next);
      case "prev":
        return run(queue.prev);
      case "fullscreen":
        return run(fullscreen.toggle);
      case "nudge-back":
        return run(() => nudge(-NUDGE_SECONDS));
      case "nudge-forward":
        return run(() => nudge(NUDGE_SECONDS));
      case "nudge-back-far":
        return run(() => nudge(-NUDGE_FAR_SECONDS));
      case "nudge-forward-far":
        return run(() => nudge(NUDGE_FAR_SECONDS));
      case "escape":
        if (fullscreen.active) {
          e.preventDefault();
          void fullscreen.exit();
        }
        return;
    }
  }

  const index = Math.max(0, items.findIndex((i) => i.key === clip?.id));
  const when = clip ? clipWhen(clip) : "";
  const line = clip ? [clip.label, when].filter(Boolean).join(" · ") : "";

  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springs.standard}
      className="report-screen-only flex flex-col gap-2.5"
    >
      <div ref={boxRef} tabIndex={-1} onKeyDown={onKeyDown} className="report-stage overflow-hidden rounded-window ring-1 ring-separator outline-none">
        <AppProviders>
          <PlayerStage
            handleRef={stageHandle}
            attachVideo={attachVideo}
            video={video}
            videoRef={videoRef}
            stageRef={setStage}
            stage={stage}
            src={queue.src}
            duration={duration}
            onSeek={seek}
            hold={{ active: effects.holding !== null, cancel: cancelHold }}
            drawings={current?.drawings}
            slows={current?.slowMotion}
            fullscreen={fullscreen}
            title={[title, line].filter(Boolean).join(" · ")}
            position={queue.isQueueActive ? { index: queue.position, total: items.length } : null}
            transport={{
              isQueueActive: queue.isQueueActive,
              canPrev: queue.canPrev,
              canNext: queue.canNext,
              onPrev: queue.prev,
              onNext: queue.next,
              onReplay: queue.replay,
              onStop: close,
              onPlayAll: () => queue.playFrom(items[0].key),
            }}
            speed={speed}
            onSpeedChange={setSpeed}
          >
            {effects.shown && <DrawingLayer key={effects.shown.id} shapes={effects.shown.shapes} step={drawingStep(effects.shown)} />}
            {clip?.note && <ClipCaption key={clip.id} text={clip.note} />}
            <AnimatePresence>
              {queue.finished && (
                <SectionEnd
                  section={title}
                  next={next}
                  onAgain={() => queue.playFrom(items[0].key)}
                  onNext={
                    next
                      ? () => {
                          if (fullscreen.active) void fullscreen.exit();
                          playSection(next.id, null);
                        }
                      : null
                  }
                  onClose={close}
                />
              )}
            </AnimatePresence>
          </PlayerStage>
        </AppProviders>
      </div>
      {/* What is playing, under the footage: the play, when, and where in the section. */}
      <div className="flex min-w-0 items-center gap-3 px-0.5">
        <p className="min-w-0 flex-1 truncate text-callout text-foreground nums">
          <span className="font-semibold">{clip?.label}</span>
          {when && <span className="text-muted-foreground"> · {when}</span>}
          {clip?.game && <span className="text-muted-foreground"> · {clip.game}</span>}
        </p>
        <span className="shrink-0 text-callout text-muted-foreground nums">{t.ofClips(index + 1, items.length)}</span>
      </div>
    </motion.div>
  );
}

/** The end of a section, on the footage: a check that springs in, then the next section or the same again. */
function SectionEnd({
  section,
  next,
  onAgain,
  onNext,
  onClose,
}: {
  section: string;
  next: NextSection | null;
  onAgain: () => void;
  onNext: (() => void) | null;
  onClose: () => void;
}) {
  const t = useCopy(PUBLIC_COPY).report;
  const reduced = useReducedMotionSafe();
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="dark absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-black/75 px-6 text-center text-white backdrop-blur-md"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={t.closePlayer}
        className="absolute top-2 right-2 flex size-9 items-center justify-center rounded-full text-white/80 outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60"
      >
        <X className="size-5" />
      </button>
      <motion.span
        initial={reduced ? false : { scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ ...springs.settle, delay: 0.05 }}
        className="flex size-10 items-center justify-center rounded-full bg-white text-[#111]"
      >
        <Check className="size-5 stroke-[3]" />
      </motion.span>
      <p className="text-[17px] font-semibold">{t.sectionDone(section)}</p>
      <div className={cn("flex flex-wrap items-center justify-center gap-2", !onNext && "mt-1")}>
        <Button size="sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" onClick={onAgain}>
          <RotateCcw />
          {t.playAgain}
        </Button>
        {onNext && next && (
          <Button size="sm" className="bg-white text-[#111] hover:bg-white/90" onClick={onNext}>
            <Play className="fill-current" />
            {t.nextSection(next.label)}
          </Button>
        )}
      </div>
    </motion.div>
  );
}
