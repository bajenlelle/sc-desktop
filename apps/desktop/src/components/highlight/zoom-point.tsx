/**
 * Where a zoom goes, over the picture while the zoom is selected: the picture shows unzoomed, with a frame around
 * the part the zoom will fill and a mark on its point. Press or drag anywhere on the picture to put the point under
 * the pointer (it follows 1:1 while held); letting go saves it, one step of the history.
 */
import { useRef, useState } from "react";
import { zoomOffset, type ZoomSection } from "@scoutable/shared/lib/highlight-zoom";

export function ZoomPoint({ zoom, onCommit }: { zoom: ZoomSection; onCommit: (point: { x: number; y: number }) => void }) {
  const [live, setLive] = useState<{ x: number; y: number } | null>(null);
  const held = useRef<number | null>(null);
  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width))) * 1000) / 1000,
      y: Math.round(Math.min(1, Math.max(0, (e.clientY - r.top) / Math.max(1, r.height))) * 1000) / 1000,
    };
  };
  const p = live ?? { x: zoom.x, y: zoom.y };
  const { ox, oy } = zoomOffset(zoom.scale, p.x, p.y);
  const size = 100 / zoom.scale;
  return (
    <div
      className="pointer-events-auto absolute inset-0 cursor-crosshair touch-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        held.current = e.pointerId;
        setLive(at(e));
      }}
      onPointerMove={(e) => {
        if (held.current === e.pointerId) setLive(at(e));
      }}
      onPointerUp={(e) => {
        if (held.current !== e.pointerId) return;
        held.current = null;
        const next = at(e);
        setLive(null);
        if (Math.abs(next.x - zoom.x) > 0.001 || Math.abs(next.y - zoom.y) > 0.001) onCommit(next);
      }}
      onPointerCancel={() => {
        held.current = null;
        setLive(null);
      }}
      data-zoom-point
    >
      {/* Outside the zoom, dimmed; the part it fills, framed. */}
      <div
        className="pointer-events-none absolute rounded-sm border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
        style={{ left: `${(ox / zoom.scale) * 100}%`, top: `${(oy / zoom.scale) * 100}%`, width: `${size}%`, height: `${size}%` }}
      />
      <div className="pointer-events-none absolute size-6 -translate-x-1/2 -translate-y-1/2" style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}>
        <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-white shadow" />
        <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-white shadow" />
      </div>
      <span className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white">
        Drag to the player · {zoom.scale}×
      </span>
    </div>
  );
}
