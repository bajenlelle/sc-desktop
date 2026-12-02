/**
 * Dragging a block attached to the timeline's track (a replay's stretch, a zoom, the song): its body moves it whole,
 * its ends trim it. The block follows the pointer 1:1 from where it was grabbed (pointer capture), snaps to what
 * the caller names within a few pixels, and says where it is on every move; letting go commits it once, as one
 * step of the history. A press that doesn't move is a click.
 *
 * Values are in the block's own seconds (source seconds for a replay or a zoom, the video's for the song); `pxPerSecond`
 * says how many pixels one of them takes on screen (a replay slowed to ½× takes twice the pixels).
 */
import { useRef, useState } from "react";
import { dragBlock, snapBlock, type BlockMode } from "@scoutable/shared/lib/highlight-timeline";

/** A press moving less than this is a click, pixels. */
const CLICK_PX = 3;
const SNAP_PX = 8;

type Bounds = { min: number; max: number; minLength: number };

export interface BlockDragLive {
  mode: BlockMode;
  range: [number, number];
  /** Where it snapped, in the block's seconds, for a guide line; null when it didn't. */
  snappedAt: number | null;
}

export function useBlockDrag({
  range,
  pxPerSecond,
  bounds,
  snapTargets,
  deltaOf,
  onLive,
  onCommit,
  onClick,
}: {
  range: [number, number];
  pxPerSecond: number;
  /** How far it may go: the same for every drag, or by what is dragged (a song's start can't go before its file). */
  bounds: Bounds | ((mode: BlockMode) => Bounds);
  snapTargets?: () => number[];
  /**
   * How many of the block's seconds a drag of `dx` pixels is, when the screen isn't even (a clip with slowed
   * stretches): from where the dragged end (the start, moving it whole) was. Even at `pxPerSecond` otherwise.
   */
  deltaOf?: (mode: BlockMode, base: [number, number], dx: number) => number;
  onLive?: (live: BlockDragLive) => void;
  onCommit: (range: [number, number], mode: BlockMode) => void;
  onClick?: (e: React.PointerEvent) => void;
}) {
  const [live, setLive] = useState<BlockDragLive | null>(null);
  const grab = useRef<{ pointerId: number; x: number; mode: BlockMode; base: [number, number]; moved: boolean; last: BlockDragLive | null } | null>(null);

  const down = (mode: BlockMode) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { pointerId: e.pointerId, x: e.clientX, mode, base: range, moved: false, last: null };
  };
  const move = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dx = e.clientX - g.x;
    if (!g.moved && Math.abs(dx) < CLICK_PX) return;
    g.moved = true;
    const b = typeof bounds === "function" ? bounds(g.mode) : bounds;
    const delta = deltaOf ? deltaOf(g.mode, g.base, dx) : dx / Math.max(1e-6, pxPerSecond);
    const dragged = dragBlock(g.base, g.mode, delta, b);
    const snapped = snapTargets ? snapBlock(dragged, g.mode, snapTargets(), SNAP_PX / pxPerSecond) : { range: dragged, at: null };
    // A snap may not take it past its bounds.
    const ok = snapped.range[0] >= b.min - 1e-6 && snapped.range[1] <= b.max + 1e-6 && snapped.range[1] - snapped.range[0] >= b.minLength - 1e-6;
    const next: BlockDragLive = { mode: g.mode, range: ok ? snapped.range : dragged, snappedAt: ok ? snapped.at : null };
    g.last = next;
    setLive(next);
    onLive?.(next);
  };
  const up = (e: React.PointerEvent) => {
    const g = grab.current;
    grab.current = null;
    if (!g || g.pointerId !== e.pointerId) return;
    setLive(null);
    if (!g.moved) {
      onClick?.(e);
      return;
    }
    const r = g.last?.range;
    if (r && (Math.abs(r[0] - g.base[0]) > 0.0005 || Math.abs(r[1] - g.base[1]) > 0.0005)) onCommit(r, g.mode);
  };

  const handlers = (mode: BlockMode) => ({
    onPointerDown: down(mode),
    onPointerMove: move,
    onPointerUp: up,
    onPointerCancel: up,
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
  });
  return { live, handlers, shown: live?.range ?? range };
}
