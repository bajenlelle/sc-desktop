/**
 * A highlight's preview: the video as it will render, on one video element (lib/sequence-player.ts) in its own
 * shape (preview-stage.tsx), with the same graphics as the export painted over it, the platforms' safe zones, the
 * watermark when the video gets one, and a scrubber over the whole video under it.
 *
 * In 9:16 the picture can be dragged sideways to move the window at that moment. Full frame shows the whole game
 * frame instead, with whatever the page puts over it: the framing editor (components/framing) or the drawing tools.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { Maximize2, Minimize2, Pause, Play } from "lucide-react";
import { drawingStep, type ClipDrawing } from "@scoutable/shared/lib/clip-drawing";
import type { ZoomSection } from "@scoutable/shared/lib/highlight-zoom";
import type { CropKeyframe } from "@scoutable/shared/lib/crop-path";
import { END_CARD_ID } from "@scoutable/shared/lib/highlight-export-plan";
import type { Sequence } from "@scoutable/shared/lib/highlight-sequence";
import { PreviewStage, type StageFormat } from "@/components/highlight/preview-stage";
import { Wordmark } from "@/components/logo";
import { DrawingLayer } from "@/components/player/drawing-layer";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { SequencePlayer, SequenceSnapshot } from "@/lib/sequence-player";
import type { TimedImage } from "@/lib/use-plan-images";
import { cn } from "@/lib/utils";

export const clockText = (t: number) => {
  const s = Math.max(0, t);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};

type Marks = { from: number | null; to: number | null; used?: [number, number][] };

/** The whole video as a track: a fill to the playhead, a tick at every clip's start, and marks when cutting. */
export function SequenceScrubber({ player, sequence, marks, label = "Position" }: {
  player: SequencePlayer;
  sequence: Sequence;
  /** Cutting: the stretch marked so far, and the stretches already in the video. */
  marks?: Marks;
  label?: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);
  const duration = Math.max(0.001, sequence.duration);

  useEffect(() => {
    let raf = 0;
    let last = -1;
    const tick = () => {
      const f = Math.min(1, Math.max(0, player.time() / duration));
      if (f !== last) {
        last = f;
        if (fillRef.current) fillRef.current.style.transform = `scaleX(${f})`;
        if (thumbRef.current) thumbRef.current.style.left = `${f * 100}%`;
        trackRef.current?.setAttribute("aria-valuenow", player.time().toFixed(1));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player, duration]);

  const seekAt = (clientX: number) => {
    const rect = trackRef.current!.getBoundingClientRect();
    player.seek(Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * duration);
  };
  const ticks = [...sequence.itemRange.values()].map(([start]) => start).filter((t) => t > 0);
  const pct = (t: number) => `${(Math.min(duration, Math.max(0, t)) / duration) * 100}%`;
  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Number(duration.toFixed(1))}
      className="group relative flex h-6 min-w-0 flex-1 cursor-pointer touch-none items-center outline-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        if (player.getSnapshot().playing) player.pause();
        dragging.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        seekAt(e.clientX);
      }}
      onPointerMove={(e) => {
        if (dragging.current === e.pointerId) seekAt(e.clientX);
      }}
      onPointerUp={() => {
        dragging.current = null;
      }}
    >
      <div className="relative h-1 w-full overflow-hidden rounded-full bg-fill-3">
        <div ref={fillRef} className="absolute inset-0 origin-left bg-foreground/70" style={{ transform: "scaleX(0)" }} />
        {marks && marks.from !== null && (
          <div className="absolute inset-y-0 bg-primary/50" style={{ left: pct(marks.from), right: marks.to !== null ? `calc(100% - ${pct(marks.to)})` : "0" }} />
        )}
      </div>
      {marks?.used?.map(([a, b]) => (
        <span
          key={a}
          className="pointer-events-none absolute top-[5px] h-[3px] rounded-full bg-primary"
          style={{ left: pct(a), width: `max(3px, calc(${pct(b)} - ${pct(a)}))` }}
          data-used
          title="Already in the video"
        />
      ))}
      {ticks.map((t) => (
        <span key={t} className="pointer-events-none absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-separator" style={{ left: pct(t) }} />
      ))}
      <div ref={thumbRef} className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground shadow-sm transition-transform group-active:scale-125 motion-reduce:transition-none" style={{ left: 0 }} />
    </div>
  );
}

export function ProjectPreview({
  player,
  videos,
  snapshot,
  sequence,
  format,
  fullFrame,
  onFullFrame,
  keyframesOf,
  zoomsOf,
  zoomPeek,
  stageOverlay,
  bridgeStill,
  images,
  textImages,
  holdDrawing,
  drawOverlay,
  watermark,
  onReframe,
  marks,
  below,
  startGlyph = false,
}: {
  player: SequencePlayer;
  videos: HTMLVideoElement[];
  snapshot: SequenceSnapshot;
  sequence: Sequence;
  /** The video's shape. */
  format: StageFormat;
  /** Show the whole game frame with the 9:16 window over it. */
  fullFrame: boolean;
  onFullFrame?: (on: boolean) => void;
  keyframesOf: (itemId: string) => CropKeyframe[] | undefined;
  /** The zooms of the clip with this id, as the export applies them. */
  zoomsOf?: (itemId: string) => ZoomSection[] | undefined;
  /** How far a zoom is taken back to the whole picture while it's aimed, 0–1. */
  zoomPeek?: { current: number };
  /** Over the picture, taking presses: where a selected zoom goes. */
  stageOverlay?: ReactNode;
  bridgeStill: string | null;
  /** Painted graphics by item id (a clip's overlay, a card), and the end card. */
  images: ReadonlyMap<string, string>;
  /** The user's text on each clip, shown between its source seconds. */
  textImages: ReadonlyMap<string, TimedImage[]>;
  /** The drawing over the frame being held, if one is. */
  holdDrawing: ClipDrawing | null;
  /** In full frame: draw on the frame instead of moving the window. */
  drawOverlay?: ReactNode;
  watermark: boolean;
  onReframe?: (phase: "start" | "move" | "end", cx: number) => void;
  /** Cutting from a game: the marks set so far, and what's in the video already. */
  marks?: Marks;
  /** Controls in the bar under the scrubber's row, on the right (cutting from a game). */
  below?: ReactNode;
  /** A large Play over the first frame while the video waits at its start (the Review view). */
  startGlyph?: boolean;
}) {
  const vertical = format === "9:16";
  const stageFormat: StageFormat = vertical && !fullFrame ? "9:16" : "16:9";
  const id = snapshot.itemId;
  const card = snapshot.spanKind === "card";
  const image = id ? images.get(id) : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <PreviewStage
        player={player}
        videos={videos}
        snapshot={snapshot}
        format={stageFormat}
        keyframesOf={keyframesOf}
        zoomsOf={fullFrame ? undefined : zoomsOf}
        zoomPeek={zoomPeek}
        bridgeStill={bridgeStill}
        onReframe={stageFormat === "9:16" ? onReframe : undefined}
        onPress={fullFrame ? undefined : () => player.toggle()}
        frameOverlay={holdDrawing && !drawOverlay ? <DrawingLayer key={snapshot.holdDrawingId ?? "hold"} shapes={holdDrawing.shapes} step={drawingStep(holdDrawing)} /> : null}
        className="flex-1"
      >
        {card && <div className="absolute inset-0 bg-[#161b24]" />}
        {card && image && <img src={image} alt="" draggable={false} className="absolute inset-0 size-full object-contain" data-preview-card={id === END_CARD_ID ? "end" : id} />}
        {!card && !fullFrame && image && <img src={image} alt="" draggable={false} className="absolute inset-0 size-full object-fill" data-preview-overlay />}
        {!card && !fullFrame && id && textImages.get(id) && <TimedImages player={player} images={textImages.get(id)!} />}
        {/* Where Instagram and TikTok put their own bar (above the top line) and caption and buttons (below the lower):
            shown only while the pointer is over the picture (its box is the parent of the stage's overlay layer). */}
        {stageFormat === "9:16" && !card && (
          <div className="absolute inset-0 opacity-0 transition-opacity duration-150 motion-reduce:transition-none [:hover>*>&]:opacity-100" data-safe-guides>
            <div className="absolute inset-x-0 top-[14%] border-t border-dashed border-white/25" />
            <div className="absolute inset-x-0 bottom-[35%] border-t border-dashed border-white/25" />
          </div>
        )}
        {/* The end card shows the brand itself: no watermark over it, as in the export. */}
        {watermark && !fullFrame && !(card && id === END_CARD_ID) && (
          <div className={cn("absolute left-1/2 w-[21%] -translate-x-1/2 opacity-80", vertical ? "bottom-[36.5%]" : "bottom-[7%] left-auto right-[2%] translate-x-0")}>
            <Wordmark className="h-auto w-full" />
          </div>
        )}
        {fullFrame && !card && drawOverlay && <div className="pointer-events-auto absolute inset-0">{drawOverlay}</div>}
        {!fullFrame && !card && stageOverlay}
        {startGlyph && !fullFrame && <StartGlyph player={player} />}
      </PreviewStage>
      <div className="flex items-center gap-2 px-1">
        <Button variant="ghost" size="icon-sm" aria-label={snapshot.playing ? "Pause" : "Play"} onClick={() => player.toggle()}>
          {snapshot.playing ? <Pause /> : <Play />}
        </Button>
        <SequenceScrubber player={player} sequence={sequence} marks={marks} />
        <TimeReadout player={player} duration={sequence.duration} />
        {vertical && onFullFrame && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={fullFrame ? "Show the video" : "Edit framing"} aria-pressed={fullFrame} onClick={() => onFullFrame(!fullFrame)}>
                {fullFrame ? <Minimize2 /> : <Maximize2 />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{fullFrame ? "Show the video" : "Edit framing: the whole picture with the window over it"}</TooltipContent>
          </Tooltip>
        )}
      </div>
      {below}
    </div>
  );
}

/**
 * A large Play over the picture while the video is paused at its very start: what to press, before the first play.
 * Checked every display frame (a seek while paused doesn't re-render the page); a press passes through to the stage,
 * which plays.
 */
function StartGlyph({ player }: { player: SequencePlayer }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const show = !player.getSnapshot().playing && player.time() < 0.05;
      const el = ref.current;
      if (el && el.dataset.shown !== String(show)) {
        el.dataset.shown = String(show);
        el.style.opacity = show ? "1" : "0";
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player]);
  return (
    <div ref={ref} aria-hidden data-start-glyph className="absolute inset-0 flex items-center justify-center transition-opacity duration-150 motion-reduce:transition-none" style={{ opacity: 0 }}>
      <span className="flex size-14 items-center justify-center rounded-full bg-black/45 text-white shadow-lg backdrop-blur-md">
        <Play className="size-6 translate-x-0.5 fill-current" />
      </span>
    </div>
  );
}

/** Images shown only while the picture is between their seconds, checked every display frame. */
function TimedImages({ player, images }: { player: SequencePlayer; images: TimedImage[] }) {
  const refs = useRef<(HTMLImageElement | null)[]>([]);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const t = player.pictureTime();
      images.forEach((im, i) => {
        const el = refs.current[i];
        if (!el) return;
        const on = t !== null && t >= im.srcFrom - 0.02 && t <= im.srcTo + 0.02;
        if (el.style.opacity !== (on ? "1" : "0")) el.style.opacity = on ? "1" : "0";
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player, images]);
  return (
    <>
      {images.map((im, i) => (
        <img key={`${im.url.length}-${i}`} ref={(el) => { refs.current[i] = el; }} src={im.url} alt="" draggable={false} className="absolute inset-0 size-full object-fill" style={{ opacity: 0 }} data-preview-text />
      ))}
    </>
  );
}

function TimeReadout({ player, duration }: { player: SequencePlayer; duration: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const text = `${clockText(player.time())} / ${clockText(duration)}`;
      if (ref.current && ref.current.textContent !== text) ref.current.textContent = text;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player, duration]);
  return <span ref={ref} className="nums min-w-24 shrink-0 whitespace-nowrap text-right text-xs text-muted-foreground" />;
}
