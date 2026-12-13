import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Maximize2, Pause, Play, RotateCcw, X } from "lucide-react";
import { VideoPlayer } from "@/components/video-player";
import { ClipScrubber } from "@/components/editor/clip-scrubber";
import { ControlButton } from "@/components/editor/transport-bar";
import { ClipCaption } from "@/components/player/clip-caption";
import { DrawingLayer } from "@/components/player/drawing-layer";
import { useVideoSrc } from "@/lib/stream";
import { useClipEffects } from "@/lib/use-clip-effects";
import { cn } from "@/lib/utils";
import { drawingStep } from "@scoutable/shared/lib/clip-drawing";
import type { ReportClipEffects, ReportClipSource } from "@scoutable/shared/lib/report-clip-source";

const NO_EFFECTS: ReportClipEffects = { drawings: [], slows: [] };

const NONE_MESSAGE: Record<Extract<ReportClipSource, { kind: "none" }>["reason"], string> = {
  no_video: "The game’s video isn’t on this computer.",
  no_sync: "This game isn’t synced to its video yet.",
};

/** Top-left, across from the tile's ⋯ menu, in the same material: the tile with nothing to play. */
function StopButton({ onClose, className }: { onClose: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label="Stop"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className={cn(
        "absolute top-1.5 left-1.5 z-30 flex size-7 items-center justify-center rounded-md bg-background/85 text-foreground shadow-xs ring-1 ring-separator backdrop-blur-sm transition-opacity duration-100 outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-selection",
        className,
      )}
    >
      <X className="size-4" />
    </button>
  );
}

/**
 * A clip of the scouting report playing in its own tile. The tile is the
 * only one holding a <video>: the report renders this for the playing clip
 * alone, and VideoPlayer gives its element back when the tile stops, so the
 * other tiles stay placeholders and nothing is left decoding in the
 * background.
 */
export function ReportClipPlayer({
  source,
  effects,
  note,
  onClose,
  onFullScreen,
  autoFocus = false,
  playRequest = 0,
  className,
}: {
  source: ReportClipSource;
  /** The clip's note, drawn on the picture as everywhere else (ClipCaption). */
  note?: string | null;
  /** Full screen: the presentation, from this clip (where it stands, seconds into what plays) on through its section (report-presenter.tsx). */
  onFullScreen?: (at: number | null) => void;
  /** The coach's drawings and slow motion, in the time of what `source` plays (reportClipEffects). */
  effects?: ReportClipEffects | null;
  onClose: () => void;
  /** Take the keyboard on opening (a click on the tile; not a row in the side panel, which keeps it). */
  autoFocus?: boolean;
  /**
   * Goes up each time the side panel's row for this clip is clicked while its
   * player is already open: a paused clip resumes, an ended one plays again
   * from its start, a playing one carries on.
   */
  playRequest?: number;
  /** On the tile's box: the selection's and the side panel's ring. */
  className?: string;
}) {
  // The game's own video through the stream protocol, or a cloud game's signed copy (null while it is signed).
  const ownSrc = useVideoSrc(source.kind === "local" ? source.path : null);
  if (source.kind === "none") return <NothingToPlay message={NONE_MESSAGE[source.reason]} onClose={onClose} autoFocus={autoFocus} className={className} />;
  const src = source.kind === "local" ? ownSrc : source.url;
  if (!src) return <NothingToPlay message={null} onClose={onClose} autoFocus={autoFocus} className={className} />;
  const clip = source.kind === "local" ? { start: source.start, end: source.end } : null;
  // A new source is a new player: the old element is released, the new one starts at the top.
  return (
    <ClipVideo
      key={`${src}|${clip?.start}|${clip?.end}`}
      src={src}
      clip={clip}
      effects={effects ?? NO_EFFECTS}
      note={note?.trim() ?? ""}
      onClose={onClose}
      onFullScreen={onFullScreen}
      autoFocus={autoFocus}
      playRequest={playRequest}
      className={className}
    />
  );
}

/** The tile with nothing to play, and why; with no message while a cloud game's copy is being signed. */
function NothingToPlay({ message, onClose, autoFocus, className }: { message: string | null; onClose: () => void; autoFocus: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={cn(
        "relative flex aspect-video items-center justify-center rounded-window bg-fill-2 p-6 text-center ring-1 ring-separator outline-none transition-shadow duration-300 focus-visible:ring-2 focus-visible:ring-selection",
        className,
      )}
    >
      {message && <p className="max-w-[30ch] text-callout text-muted-foreground [text-wrap:balance]">{message}</p>}
      <StopButton onClose={onClose} />
    </div>
  );
}

/**
 * The footage with its controls docked under it, never over it, as every
 * player in the app has them: play/pause, the scrubber and Stop in a black
 * row inside the tile's own 16:9 box (the picture gives up the row's height,
 * so opening a clip moves nothing in the report).
 * The game's own video plays the clip's stretch (`clip`) and stops at its end;
 * an uploaded copy plays from 0 to the end of the file. At the end the last
 * frame stays, with Replay over it. The coach's drawings freeze their frames
 * and slow motion slows its stretch, as in the editor and the players' views;
 * a held frame counts as playing.
 */
function ClipVideo({
  src,
  clip,
  effects,
  note,
  onClose,
  onFullScreen,
  autoFocus,
  playRequest,
  className,
}: {
  src: string;
  note: string;
  onFullScreen?: (at: number | null) => void;
  /** The clip within the game's video; null for an uploaded copy (the whole file). */
  clip: { start: number; end: number } | null;
  effects: ReportClipEffects;
  onClose: () => void;
  autoFocus: boolean;
  playRequest: number;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  const start = clip?.start ?? 0;
  const end = clip?.end ?? duration;
  const fx = useClipEffects(video, effects, 1, !failed);
  // A held frame is part of playback: the controls read "playing".
  const live = playing || fx.holding !== null;
  const markers = useMemo(() => effects.drawings.map((d) => ({ id: d.id, t: d.at, hold: d.hold })), [effects.drawings]);
  const bands = useMemo(() => effects.slows.map((s) => ({ id: s.id, t: s.at, length: s.length, rate: s.rate })), [effects.slows]);

  // Once, when the player opens (a new source is a new player).
  useEffect(() => {
    setVideo(videoRef.current);
    if (autoFocus) rootRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    // play() rejects when the source can't play; VideoPlayer already says why.
    const begin = () => {
      setDuration(v.duration || 0);
      if (clip) v.currentTime = clip.start;
      v.play().catch(() => {});
    };
    const onDuration = () => setDuration(v.duration || 0);
    const onPlay = () => {
      setPlaying(true);
      setEnded(false);
    };
    const onPause = () => setPlaying(false);
    // The game's video runs on past the clip: stop at its end (or past it, timeupdate is coarse).
    const onTimeUpdate = () => {
      if (!clip || v.seeking || v.currentTime < clip.end) return;
      if (!v.paused) v.pause();
      setEnded(true);
    };
    const onEnded = () => setEnded(true);
    v.addEventListener("loadedmetadata", begin);
    v.addEventListener("durationchange", onDuration);
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    v.addEventListener("timeupdate", onTimeUpdate);
    v.addEventListener("ended", onEnded);
    if (v.readyState >= 1) begin();
    return () => {
      v.removeEventListener("loadedmetadata", begin);
      v.removeEventListener("durationchange", onDuration);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
      v.removeEventListener("timeupdate", onTimeUpdate);
      v.removeEventListener("ended", onEnded);
    };
    // The source and the clip are the player's key: they never change under a mounted player.
  }, []);

  function replay() {
    const v = videoRef.current;
    if (!v) return;
    fx.cancel();
    v.currentTime = start;
    setEnded(false);
    v.play().catch(() => {});
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    // Pausing a held frame ends the hold where it stands; the drawing stays while the frame does.
    if (fx.holding) fx.cancel();
    else if (ended) replay();
    else if (v.paused) v.play().catch(() => {});
    else v.pause();
  }

  // The side panel's row for this clip was clicked: bring it to life unless it is playing.
  const seenRequest = useRef(playRequest);
  useEffect(() => {
    if (playRequest === seenRequest.current) return;
    seenRequest.current = playRequest;
    const v = videoRef.current;
    if (!v) return;
    if (ended) replay();
    else if (v.paused && !fx.holding) v.play().catch(() => {});
  }, [playRequest]);

  function seek(t: number) {
    const v = videoRef.current;
    if (!v) return;
    fx.cancel();
    const to = Math.min(Math.max(t, start), end);
    v.currentTime = to;
    if (to < end) setEnded(false);
  }

  // Space plays and pauses while the player has focus; a focused button keeps its own Space.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== " " || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target !== e.currentTarget && (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    e.stopPropagation();
    togglePlay();
  }

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={cn(
        "group/player relative isolate flex aspect-video flex-col overflow-hidden rounded-window bg-black ring-1 ring-separator outline-none transition-shadow duration-300 focus-visible:ring-2 focus-visible:ring-selection",
        className,
      )}
    >
      <div className="relative min-h-0 flex-1">
        {/* A click on the footage plays and pauses, like any player. */}
        <div onClick={togglePlay} className="h-full w-full [&>div]:h-full [&>div]:rounded-none [&_video]:h-full [&_video]:object-contain">
          <VideoPlayer src={src} videoRef={videoRef} onLoadFailure={(f) => setFailed(f !== null)} />
        </div>

        {fx.shown && !failed && <DrawingLayer key={fx.shown.id} shapes={fx.shown.shapes} step={drawingStep(fx.shown)} />}
        {note && !failed && <ClipCaption text={note} />}

        {ended && !failed && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
          <button
            type="button"
            onClick={replay}
            className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-black/60 px-3.5 py-1.5 text-callout font-medium text-white ring-1 ring-white/15 backdrop-blur-md transition-colors duration-100 outline-none hover:bg-black/75 focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <RotateCcw className="size-4" />
            Replay
          </button>
        </div>
        )}

        {/* A file that can't play says why over the picture; Stop stays reachable on it. */}
        {failed && <StopButton onClose={onClose} />}
      </div>

      {!failed && (
        <div role="group" aria-label="Player controls" className="dark flex h-9 shrink-0 items-center gap-1 px-1 text-white">
          <ControlButton label={live ? "Pause" : "Play"} shortcut="Space" onClick={togglePlay} className="size-7 [&_svg]:size-4">
            {live ? <Pause className="fill-current" /> : <Play className="translate-x-px fill-current" />}
          </ControlButton>
          {video && end > start ? (
            <ClipScrubber video={video} start={start} end={end} onSeek={seek} drawings={markers} slows={bands} showTimes={false} className="min-w-0 flex-1" />
          ) : (
            <div className="h-6 flex-1" />
          )}
          {onFullScreen && (
            <ControlButton
              label="Full screen"
              onClick={() => {
                // The tile pauses; the presentation goes on from where it stood (from the top once it has ended).
                const v = videoRef.current;
                v?.pause();
                onFullScreen(v && !ended ? v.currentTime : null);
              }}
              className="size-7 [&_svg]:size-4"
            >
              <Maximize2 />
            </ControlButton>
          )}
          <ControlButton label="Stop" onClick={onClose} className="size-7 [&_svg]:size-4">
            <X />
          </ControlButton>
        </div>
      )}
    </div>
  );
}
