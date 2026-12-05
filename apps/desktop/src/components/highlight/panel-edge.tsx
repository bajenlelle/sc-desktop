/**
 * The edge of one of the highlight editor's side panels (2026-12-05): drag it to make the panel wider or narrower.
 * It looks like the app's other panel dividers (components/ui/resizable.tsx): the line thickens and darkens under the
 * pointer and while it is dragged. It follows the pointer 1:1 and stops at the panel's limits; a double-click puts the
 * usual width back; with focus, ← and → move it.
 *
 * It goes inside the panel (which is `relative` and doesn't scroll itself), over its border, so it is as tall as the
 * panel and no taller. (Placed as a grid item of the editor instead, WebKit sized it to the whole grid.)
 */
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";

const KEY_STEP = 16;

export function PanelEdge({
  label,
  side,
  width,
  min,
  max,
  onWidth,
  onReset,
}: {
  label: string;
  /** Which side of the preview the panel is on: a left panel's edge is its right border, a right panel's its left. */
  side: "left" | "right";
  width: number;
  min: number;
  max: number;
  /** A new width; `done` when it's let go (or set by a key), to be kept. */
  onWidth: (width: number, done: boolean) => void;
  onReset: () => void;
}) {
  const drag = useRef<{ id: number; x: number; width: number; last: number } | null>(null);
  const [active, setActive] = useState(false);
  // Dragging the edge to the right widens a left panel and narrows a right one.
  const dir = side === "left" ? 1 : -1;
  const clamp = (v: number) => Math.min(max, Math.max(min, v));

  const end = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    drag.current = null;
    setActive(false);
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
    onWidth(d.last, true);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      tabIndex={0}
      data-active={active || undefined}
      data-panel-edge={side}
      // Centred on the border: a left panel's last pixel, a right panel's first.
      style={side === "left" ? { right: -5 } : { left: -4 }}
      className={cn(
        "absolute inset-y-0 z-20 w-[9px] cursor-col-resize touch-none select-none focus-visible:outline-none",
        "after:absolute after:inset-y-0 after:left-1/2 after:w-[3px] after:-translate-x-1/2 after:rounded-full after:transition-colors after:duration-150 motion-reduce:after:transition-none",
        "hover:after:bg-separator-strong focus-visible:after:bg-ring data-[active]:after:bg-muted-foreground/60",
      )}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, x: e.clientX, width, last: width };
        setActive(true);
        // The resize cursor and no text selection anywhere while the edge is held.
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d?.id !== e.pointerId) return;
        d.last = clamp(d.width + (e.clientX - d.x) * dir);
        onWidth(d.last, false);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        e.stopPropagation();
        onWidth(clamp(width + (e.key === "ArrowRight" ? KEY_STEP : -KEY_STEP) * dir), true);
      }}
    />
  );
}
