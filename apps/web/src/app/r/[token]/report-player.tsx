"use client";

/**
 * A scouting report's clip in the playlists' player: the watch view's
 * PlayerStage in its one-clip form (play and pause, Replay, speed, full
 * screen, and the timeline with the coach's drawings and slow motion). A
 * drawing freezes its frame and stays in full screen on every device, the
 * iPhone's full-window layer included. The clip's note stays in the caption
 * under it, as before.
 *
 * One clip plays at a time across the page, and the viewer's speed carries
 * from one clip to the next: both live here, outside React, for every tile to
 * read. The page is outside the signed-in app, so the player brings the app's
 * providers along (its tooltips and motion), as the watch view has them.
 */
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type Ref, type RefObject } from "react";
import { flushSync } from "react-dom";
import { drawingStep } from "@scoutable/shared/lib/clip-drawing";
import { isWatchedPosition } from "@scoutable/shared/lib/clip-timing";
import type { ReportClip } from "@scoutable/shared/lib/scouting-report";
import { AppProviders } from "@/components/providers";
import { ClipCaption } from "@/components/player/clip-caption";
import { DrawingLayer } from "@/components/player/drawing-layer";
import { PlayerStage, type PlayerStageHandle } from "@/components/player/player-stage";
import { useClipEffects } from "@/components/player/use-clip-effects";
import { useMediaDuration } from "@/components/player/use-media";
import { useStageFullscreen } from "@/components/player/use-stage-fullscreen";
import { useReportReading } from "./report-reading";

let activeClip: string | null = null;
let activeSection: string | null = null;
let viewerSpeed = 1;
const listeners = new Set<() => void>();

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

function notifyAll() {
  for (const notify of listeners) notify();
}

/** The id of the clip playing on the page, or null. */
export function useActiveReportClip(): string | null {
  return useSyncExternalStore(subscribe, () => activeClip, () => null);
}

/** Plays this clip's tile; the one that was playing (a tile or a section) goes back to its posters. */
export function setActiveReportClip(id: string | null) {
  if (activeClip === id && activeSection === null) return;
  activeClip = id;
  activeSection = null;
  notifyAll();
}

/** The section playing its clips one after another, or null. */
export function useActiveReportSection(): string | null {
  return useSyncExternalStore(subscribe, () => activeSection, () => null);
}

function setActiveSection(id: string | null) {
  if (activeSection === id && activeClip === null) return;
  activeSection = id;
  activeClip = null;
  notifyAll();
}

/** Each mounted section player's way in: plays a clip of its queue, inside the caller's tap. */
const sectionStarters = new Map<string, (clipId: string | null) => void>();

/** A section player registers how to start it while it is on the page. */
export function useSectionStarter(sectionId: string, start: (clipId: string | null) => void) {
  const ref = useRef(start);
  useLayoutEffect(() => {
    ref.current = start;
  });
  useLayoutEffect(() => {
    const run = (clipId: string | null) => ref.current(clipId);
    sectionStarters.set(sectionId, run);
    return () => {
      if (sectionStarters.get(sectionId) === run) sectionStarters.delete(sectionId);
    };
  }, [sectionId]);
}

/**
 * Plays a section's clips in its player, from this clip (null: where the
 * reader left off). All in the tap: the player mounts at once (flushSync) and
 * its video gets the source and plays inside the gesture, which is what lets
 * a phone play it with sound.
 */
export function playSection(sectionId: string, clipId: string | null) {
  flushSync(() => setActiveSection(sectionId));
  sectionStarters.get(sectionId)?.(clipId);
}

let sectionClip: string | null = null;

/** The clip a section's player is on, for its tile in the grid to show it. */
export function useSectionClip(): string | null {
  return useSyncExternalStore(subscribe, () => sectionClip, () => null);
}

export function setSectionClip(id: string | null) {
  if (sectionClip === id) return;
  sectionClip = id;
  notifyAll();
}

/** Closes a section's player; its clips go back to their posters. */
export function closeSection(sectionId: string) {
  if (activeSection === sectionId) setActiveSection(null);
}

function useViewerSpeed(): number {
  return useSyncExternalStore(subscribe, () => viewerSpeed, () => 1);
}

function setViewerSpeed(speed: number) {
  viewerSpeed = speed;
  notifyAll();
}

/** What the tile asks of its player from the keyboard. */
export interface ReportClipPlayerHandle {
  togglePlay: () => void;
  pause: () => void;
  replay: () => void;
  nudge: (seconds: number) => void;
  toggleFullscreen: () => void;
  /** Leaves full screen; false when the player wasn't in it. */
  exitFullscreen: () => boolean;
}

export const NO_DRAWINGS: NonNullable<ReportClip["drawings"]> = [];
export const NO_SLOWS: NonNullable<ReportClip["slowMotion"]> = [];
const noop = () => {};

export function useViewerSpeedState(): [number, (speed: number) => void] {
  return [useViewerSpeed(), setViewerSpeed];
}

/** A clip's file played this far counts as watched for the reader (once per play). */
function useRecordWatched(video: HTMLVideoElement | null, clipKey: string) {
  const reading = useReportReading();
  const onWatched = reading?.onWatched;
  useEffect(() => {
    if (!video || !onWatched) return;
    let done = false;
    const check = () => {
      if (done || !isWatchedPosition(video.currentTime, video.duration)) return;
      done = true;
      onWatched(clipKey);
    };
    // A replay from the start is a new play.
    const onSeeked = () => {
      if (video.currentTime < 0.5) done = false;
    };
    video.addEventListener("timeupdate", check);
    video.addEventListener("ended", check);
    video.addEventListener("seeked", onSeeked);
    return () => {
      video.removeEventListener("timeupdate", check);
      video.removeEventListener("ended", check);
      video.removeEventListener("seeked", onSeeked);
    };
  }, [video, clipKey, onWatched]);
}

export function ReportClipPlayer({
  clip,
  title,
  src,
  video,
  videoRef,
  attachVideo,
  handleRef,
}: {
  clip: ReportClip;
  /** The full-screen bar's line: the play and when it happened. */
  title: string;
  /** The clip file the tile set on the video (the source of the rate it keeps). */
  src: string;
  /** The tile's video element (useMediaElement): the tile gives it its source and plays it, inside the tap. */
  video: HTMLVideoElement | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  attachVideo: (el: HTMLVideoElement | null) => void;
  handleRef?: Ref<ReportClipPlayerHandle>;
}) {
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const stageHandle = useRef<PlayerStageHandle | null>(null);
  const fullscreen = useStageFullscreen(stage);
  const duration = useMediaDuration(video);
  const speed = useViewerSpeed();
  // The coach's drawings freeze their frames and slow motion slows its stretch, in the clip file's time.
  const effects = useClipEffects(video, { drawings: clip.drawings ?? NO_DRAWINGS, slows: clip.slowMotion ?? NO_SLOWS }, speed, true);
  const cancelHold = effects.cancel;
  useRecordWatched(video, clip.clipKey);

  const seek = useCallback(
    (t: number) => {
      const el = videoRef.current;
      if (!el || duration === null) return;
      cancelHold();
      el.currentTime = Math.min(Math.max(t, 0), Math.max(0, duration - 0.05));
    },
    [videoRef, duration, cancelHold],
  );

  const replay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    cancelHold();
    el.currentTime = 0;
    el.play().catch(() => {});
  }, [videoRef, cancelHold]);

  useImperativeHandle(
    handleRef,
    () => ({
      togglePlay: () => stageHandle.current?.togglePlay(),
      pause: () => {
        cancelHold();
        videoRef.current?.pause();
      },
      replay,
      nudge: (seconds) => {
        const el = videoRef.current;
        if (el) seek(el.currentTime + seconds);
      },
      toggleFullscreen: fullscreen.toggle,
      exitFullscreen: () => {
        if (!fullscreen.active) return false;
        void fullscreen.exit();
        return true;
      },
    }),
    [cancelHold, videoRef, replay, seek, fullscreen],
  );

  return (
    <AppProviders>
      <PlayerStage
        handleRef={stageHandle}
        attachVideo={attachVideo}
        video={video}
        videoRef={videoRef}
        stageRef={setStage}
        stage={stage}
        src={src}
        duration={duration}
        onSeek={seek}
        hold={{ active: effects.holding !== null, cancel: cancelHold }}
        drawings={clip.drawings}
        slows={clip.slowMotion}
        fullscreen={fullscreen}
        title={title}
        single
        transport={{ isQueueActive: true, canPrev: false, canNext: false, onPrev: noop, onNext: noop, onReplay: replay, onStop: noop }}
        speed={speed}
        onSpeedChange={setViewerSpeed}
      >
        {effects.shown && <DrawingLayer key={effects.shown.id} shapes={effects.shown.shapes} step={drawingStep(effects.shown)} />}
        {clip.note && <ClipCaption text={clip.note} />}
      </PlayerStage>
    </AppProviders>
  );
}
