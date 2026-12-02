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
 * While the player waits for the first frame after a cut ("bridge"), a still
 * of that frame covers the video, inside the same moving layer.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cropTranslateX, cropWidthFrac, cxAt, type CropKeyframe } from "@scoutable/shared/lib/crop-path";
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
  bridgeStill,
  children,
  className,
}: {
  player: SequencePlayer;
  videos: HTMLVideoElement[];
  snapshot: SequenceSnapshot;
  format: StageFormat;
  /** The pan of the clip with this id; none = the middle. */
  keyframesOf: (itemId: string) => CropKeyframe[] | undefined;
  /** The still to show while the player bridges a cut; null = the video as it is. */
  bridgeStill: string | null;
  /** Drawn over the stage, stage-sized: a card, text, guides. */
  children?: ReactNode;
  className?: string;
}) {
  const roomRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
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

  const keyframesRef = useRef(keyframesOf);
  useLayoutEffect(() => {
    keyframesRef.current = keyframesOf;
  });

  // The frame's size and place, every display frame: its width from the video's own shape, its place from the pan.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || stageH === 0) return;
    let raf = 0;
    let lastW = -1;
    let lastX = NaN;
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
      }
      if (w !== lastW) {
        frame.style.width = `${w}px`;
        lastW = w;
      }
      if (x !== lastX) {
        frame.style.transform = `translate3d(${x}px, 0, 0)`;
        lastX = x;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player, format, stageW, stageH]);

  return (
    <div ref={roomRef} className={cn("flex h-full min-h-0 w-full min-w-0 items-center justify-center", className)}>
      <div className="dark relative overflow-hidden rounded-xl bg-black" style={{ width: stageW, height: stageH }} data-stage-format={format}>
        <div ref={frameRef} data-stage-frame className="absolute left-0 top-0 h-full will-change-transform">
          {/* The videos are put here by hand (they outlive this component's renders); React owns nothing inside. */}
          <div ref={hostRef} className="absolute inset-0" />
          {snapshot.bridge && bridgeStill && <img src={bridgeStill} alt="" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full object-contain" />}
        </div>
        {children && <div className="absolute inset-0">{children}</div>}
      </div>
    </div>
  );
}
