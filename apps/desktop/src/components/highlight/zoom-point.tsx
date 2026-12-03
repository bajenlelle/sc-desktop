/**
 * Aiming a selected zoom, over the picture. The picture shows the zoom as it will be; press on it and it eases back
 * to the whole picture (`peek`), with a frame around the part the zoom will fill and a mark on its point. The point
 * follows the pointer 1:1 while it's held; letting go saves it (one step of the history) and the picture eases back
 * into the zoom, so the result shows at once.
 */
import { useEffect, useRef, useState } from "react";
import { animate, motion, type AnimationPlaybackControls } from "framer-motion";
import { zoomOffset, type ZoomSection } from "@scoutable/shared/lib/highlight-zoom";
import { springs, useReducedMotionSafe } from "@/lib/motion";

export function ZoomPoint({ zoom, peek, onCommit }: { zoom: ZoomSection; peek: { current: number }; onCommit: (point: { x: number; y: number }) => void }) {
  const reduced = useReducedMotionSafe();
  const [live, setLive] = useState<{ x: number; y: number } | null>(null);
  const held = useRef<number | null>(null);
  const anim = useRef<AnimationPlaybackControls | null>(null);
  const ease = (to: number) => {
    anim.current?.stop();
    if (reduced) {
      peek.current = to;
      return;
    }
    anim.current = animate(peek.current, to, { ...springs.standard, onUpdate: (v) => (peek.current = v) });
  };
  // Gone mid-aim (the playhead left the clip, the zoom was removed): the picture goes back into the zoom at once.
  useEffect(
    () => () => {
      anim.current?.stop();
      peek.current = 0;
    },
    [peek],
  );
  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width))) * 1000) / 1000,
      y: Math.round(Math.min(1, Math.max(0, (e.clientY - r.top) / Math.max(1, r.height))) * 1000) / 1000,
    };
  };
  const release = (e: React.PointerEvent<HTMLDivElement> | null) => {
    held.current = null;
    const next = e ? at(e) : null;
    setLive(null);
    ease(0);
    if (next && (Math.abs(next.x - zoom.x) > 0.001 || Math.abs(next.y - zoom.y) > 0.001)) onCommit(next);
  };
  const p = live ?? { x: zoom.x, y: zoom.y };
  const { ox, oy } = zoomOffset(zoom.scale, p.x, p.y);
  const size = 100 / zoom.scale;
  const aiming = live !== null;
  return (
    <div
      className="pointer-events-auto absolute inset-0 cursor-crosshair touch-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        held.current = e.pointerId;
        setLive(at(e));
        ease(1);
      }}
      onPointerMove={(e) => {
        if (held.current === e.pointerId) setLive(at(e));
      }}
      onPointerUp={(e) => {
        if (held.current === e.pointerId) release(e);
      }}
      onPointerCancel={() => release(null)}
      // The pointer was taken away (the window lost focus mid-aim): end the aim as if it was let go where it was.
      onLostPointerCapture={() => {
        if (held.current !== null) release(null);
      }}
      data-zoom-point
      data-aiming={aiming || undefined}
    >
      {/* While aiming: outside the zoom dimmed, the part it fills framed, its point marked. */}
      <motion.div className="pointer-events-none absolute inset-0" initial={false} animate={{ opacity: aiming ? 1 : 0 }} transition={reduced ? { duration: 0 } : { duration: 0.18 }}>
        <div
          className="absolute rounded-md border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
          style={{ left: `${(ox / zoom.scale) * 100}%`, top: `${(oy / zoom.scale) * 100}%`, width: `${size}%`, height: `${size}%` }}
          data-zoom-frame
        />
        <div className="absolute size-6 -translate-x-1/2 -translate-y-1/2" style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}>
          <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-white shadow" />
          <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-white shadow" />
        </div>
      </motion.div>
      <span className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-white backdrop-blur-sm">
        {aiming ? `Let go on the player · ${zoom.scale}×` : `Zoom ${zoom.scale}× · press and drag to aim`}
      </span>
    </div>
  );
}
