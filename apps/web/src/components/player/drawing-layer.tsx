"use client";

/**
 * A coach's drawing over the footage while the frame is held: fitted to the
 * 16:9 frame inside the stage (full screen may be wider or taller), under
 * the note's pill. Read only; the coach draws in the desktop editor.
 */
import { useEffect, useId } from "react";
import type { DrawingShape } from "@scoutable/shared/lib/clip-drawing";
import { loadCardFonts } from "@/lib/card-painter";
import { useReducedMotionSafe } from "@/lib/motion";
import { DrawingLabels, DrawingShapes } from "./drawing-svg";
import { useFrameBox } from "./frame-box";

export function DrawingLayer({
  shapes,
  step,
  animate = true,
}: {
  shapes: DrawingShape[];
  /** Seconds between the shapes when they come one by one (drawingStep). */
  step?: number;
  animate?: boolean;
}) {
  const [ref, frame] = useFrameBox();
  const id = useId();
  const reduced = useReducedMotionSafe();
  // The export's font, so a label is as wide as in the file.
  useEffect(() => {
    void loadCardFonts().catch(() => {});
  }, []);
  const motion = animate && !reduced;
  // Reduced motion keeps the order, and has each shape there at once.
  const steps = animate && step !== undefined ? { step, still: reduced } : null;
  return (
    <div ref={ref} aria-hidden className="pointer-events-none absolute inset-0 z-[10]">
      {frame && shapes.length > 0 && (
        <div className="absolute inset-0 m-auto" style={{ width: frame.width, height: frame.height }}>
          <DrawingShapes shapes={shapes} frame={frame} animate={motion} turning={!reduced} steps={steps} idPrefix={`dl${id}`} />
          <DrawingLabels shapes={shapes} frame={frame} animate={motion} steps={steps} />
        </div>
      )}
    </div>
  );
}
