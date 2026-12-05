/**
 * The highlight's picture in the shape it will have: a 9:16 stage that shows
 * what the export's crop cuts out, or the whole 16:9 frame.
 *
 * In 9:16 the frame is laid out at the stage's height and its full width,
 * and moved sideways inside a clipped box so the crop window (crop-path.ts,
 * the same maths as the export) fills it. The move is a transform written
 * every display frame from the second on screen, so the window follows the
 * player as it will in the file. Everything is plain elements: nothing
 * canvas-backed may sit over the video in WKWebView.
 *
 * In 9:16, dragging the picture sideways moves the window (`onReframe`): the
 * frame follows the pointer 1:1 from where it was grabbed, and the window is
 * kept inside the frame as the export keeps it. A press without a drag is a
 * click (`onPress`: play or pause).
 *
 * While the player waits for the first frame after a cut ("bridge"), a still
 * of that frame covers the video, inside the same moving layer.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { clampCx, cropTranslateX, cropWidthFrac, cxAt, type CropKeyframe } from "@scoutable/shared/lib/crop-path";
import { zoomAt, zoomOffset, type ZoomSection } from "@scoutable/shared/lib/highlight-zoom";
import type { SequencePlayer, SequenceSnapshot } from "@/lib/sequence-player";
import { cn } from "@/lib/utils";

export type StageFormat = "9:16" | "16:9";

const RATIO: Record<StageFormat, number> = { "9:16": 9 / 16, "16:9": 16 / 9 };

export function PreviewStage({
  player,
  videos,
  snapshot,
  format,
  keyframesOf,
  zoomsOf,
  zoomPeek,
  bridgeStill,
  onReframe,
  onPress,
  frameOverlay,
  children,
  className,
}: {
  player: SequencePlayer;
  videos: HTMLVideoElement[];
  snapshot: SequenceSnapshot;
  format: StageFormat;
  /** The pan of the clip with this id; none = the middle. */
  keyframesOf: (itemId: string) => CropKeyframe[] | undefined;
  /** The zooms of the clip with this id (highlight-zoom.ts): the picture enlarged around a point, as the export does. */
  zoomsOf?: (itemId: string) => ZoomSection[] | undefined;
  /** 0–1: how far the zoom is taken back to the whole picture (aiming a zoom shows what's around it). */
  zoomPeek?: { current: number };
  /** The still to show while the player bridges a cut; null = the video as it is. */
  bridgeStill: string | null;
  /** A drag of the picture in 9:16: the window's new centre, as it moves and when it's let go. */
  onReframe?: (phase: "start" | "move" | "end", cx: number) => void;
  /** A press on the picture that wasn't a drag. */
  onPress?: () => void;
  /** Drawn over the game frame, moving with it: a drawing on a held frame. */
  frameOverlay?: ReactNode;
  /** Drawn over the stage, stage-sized: a card, text, guides. */
  children?: ReactNode;
  className?: string;
}) {
  const roomRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = roomRef.current;
    if (!el) return;
    const measure = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The stage: the largest box of the format's shape that fits the room.
  const ratio = RATIO[format];
  const stageH = Math.floor(Math.min(room.h, room.w / ratio));
  const stageW = Math.floor(stageH * ratio);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    for (const v of videos) {
      v.className = "absolute inset-0 h-full w-full object-contain";
      host.appendChild(v);
    }
    return () => {
      for (const v of videos) v.remove();
    };
  }, [videos]);

  /** The window's centre and the frame's width on screen, as last drawn: where a drag starts from. */
  const drawn = useRef({ cx: 0.5, frameW: 0, cropW: 1 });
  const drag = useRef<{ pointerId: number; x: number; cx: number; moved: boolean } | null>(null);
  const keyframesRef = useRef(keyframesOf);
  const zoomsRef = useRef(zoomsOf);
  useLayoutEffect(() => {
    keyframesRef.current = keyframesOf;
    zoomsRef.current = zoomsOf;
  });

  // The frame's size and place, every display frame: its width from the video's own shape, its place from the pan.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || stageH === 0) return;
    let raf = 0;
    let lastW = -1;
    let lastX = NaN;
    let lastZoom = "";
    const tick = () => {
      const v = player.video();
      const shape = v.videoWidth > 0 && v.videoHeight > 0 ? v.videoWidth / v.videoHeight : 16 / 9;
      let w = stageW;
      let x = 0;
      if (format === "9:16") {
        w = stageH * shape;
        const itemId = player.getSnapshot().itemId;
        const at = player.pictureTime();
        const cx = itemId !== null && at !== null ? cxAt(keyframesRef.current(itemId), at) : 0.5;
        x = cropTranslateX(cx, cropWidthFrac(shape, 1), w, stageW);
        drawn.current = { cx: clampCx(cx, cropWidthFrac(shape, 1)), frameW: w, cropW: cropWidthFrac(shape, 1) };
      }
      if (w !== lastW) {
        frame.style.width = `${w}px`;
        lastW = w;
      }
      if (x !== lastX) {
        frame.style.transform = `translate3d(${x}px, 0, 0)`;
        lastX = x;
      }
      // The zoom, over the picture as it's seen (after the 9:16 window), as the export applies it.
      const zl = zoomRef.current;
      if (zl) {
        const itemId = player.getSnapshot().itemId;
        const at = player.pictureTime();
        const zs = itemId !== null && at !== null ? zoomsRef.current?.(itemId) : undefined;
        const found = zs && at !== null ? zoomAt(zs, at) : { z: 1, x: 0.5, y: 0.5 };
        const { x: fx, y: fy } = found;
        const z = 1 + (found.z - 1) * (1 - Math.min(1, Math.max(0, zoomPeek?.current ?? 0)));
        const { ox, oy } = zoomOffset(z, fx, fy);
        const t = z === 1 ? "none" : `translate3d(${-ox * stageW}px, ${-oy * stageH}px, 0) scale(${z})`;
        if (t !== lastZoom) {
          zl.style.transform = t;
          lastZoom = t;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player, format, stageW, stageH, zoomPeek]);

  // A wide picture sits on the controls under it (a tall room would leave a gap between them); a tall one fills.
  return (
    <div ref={roomRef} className={cn("flex h-full min-h-0 w-full min-w-0 justify-center", format === "16:9" ? "items-end" : "items-center", className)}>
      <div
        className={cn("dark relative touch-none overflow-hidden rounded-xl bg-black select-none", onReframe && format === "9:16" && "cursor-grab active:cursor-grabbing")}
        style={{ width: stageW, height: stageH }}
        data-stage-format={format}
        onPointerDown={(e) => {
          if (e.button !== 0 || (!onReframe && !onPress)) return;
          drag.current = { pointerId: e.pointerId, x: e.clientX, cx: drawn.current.cx, moved: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.pointerId !== e.pointerId || !onReframe || format !== "9:16" || drawn.current.frameW === 0) return;
          const dx = e.clientX - d.x;
          if (!d.moved) {
            if (Math.abs(dx) < 3) return;
            d.moved = true;
            onReframe("start", d.cx);
          }
          // Dragging the picture right shows more of its left: the window moves the other way.
          onReframe("move", clampCx(d.cx - dx / drawn.current.frameW, drawn.current.cropW));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (!d || d.pointerId !== e.pointerId) return;
          if (d.moved) onReframe?.("end", clampCx(d.cx - (e.clientX - d.x) / drawn.current.frameW, drawn.current.cropW));
          else onPress?.();
        }}
        onPointerCancel={() => {
          const d = drag.current;
          drag.current = null;
          if (d?.moved) onReframe?.("end", drawn.current.cx);
        }}
      >
        <div ref={zoomRef} data-stage-zoom className="absolute inset-0 origin-top-left will-change-transform">
          <div ref={frameRef} data-stage-frame className="absolute left-0 top-0 h-full will-change-transform">
            {/* The videos are put here by hand (they outlive this component's renders); React owns nothing inside. */}
            <div ref={hostRef} className="absolute inset-0" />
            {snapshot.bridge && bridgeStill && <img src={bridgeStill} alt="" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full object-contain" />}
            {frameOverlay}
          </div>
        </div>
        {children && <div className="pointer-events-none absolute inset-0 [&_.pointer-events-auto]:pointer-events-auto">{children}</div>}
      </div>
    </div>
  );
}
