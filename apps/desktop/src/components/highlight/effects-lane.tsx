/**
 * A clip's Effects lane, under it on the timeline: its slow motion, its frames held with a drawing and its zooms, as
 * blocks where they happen. It belongs to its clip and moves with it.
 *
 * - Drag a block to move it; drag an end of a slow motion or a zoom to make it longer or shorter (use-block-drag).
 * - Click a block to change it: a zoom shows its point over the picture, a held frame opens its drawing, a slow
 *   motion its settings in the inspector.
 * - Effects that share a moment stack on rows of their own (laneRows); the lane is one row otherwise.
 * - Hover the empty lane for a +: slow motion, a held frame or a zoom right at that moment.
 */
import { useState } from "react";
import { Pause, Plus, Snail, ZoomIn } from "lucide-react";
import type { ClipDrawing } from "@scoutable/shared/lib/clip-drawing";
import { clampSlowLength, slowRoom, SLOW_MIN_LENGTH, type SlowSection } from "@scoutable/shared/lib/clip-timeline";
import type { HighlightClipItem } from "@scoutable/shared/lib/highlight-project";
import { clipLaneSpans, laneRows } from "@scoutable/shared/lib/highlight-timeline";
import { freeRoom, MIN_ZOOM_SECONDS, type ZoomSection } from "@scoutable/shared/lib/highlight-zoom";
import { formatLength } from "@/components/highlight/highlight-parts";
import { useBlockDrag } from "@/components/highlight/use-block-drag";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export const EFFECT_ROW_H = 16;
const ROW_GAP = 2;

/** How tall a lane of `rows` rows is, pixels. */
export const effectsLaneHeight = (rows: number) => Math.max(1, rows) * (EFFECT_ROW_H + ROW_GAP) + ROW_GAP;

export type EffectKind = "slow" | "freeze" | "zoom";

export interface EffectsLaneActions {
  onSlows: (clipId: string, slows: SlowSection[]) => void;
  onSlowClick: (clipId: string, slowId: string) => void;
  onFreezeMove: (clipId: string, drawing: ClipDrawing) => void;
  onFreezeOpen: (clipId: string, drawing: ClipDrawing) => void;
  onZoom: (clipId: string, zoom: ZoomSection) => void;
  onZoomSelect: (clipId: string, zoomId: string) => void;
  /** A new effect at source second `t`. */
  onAdd: (clipId: string, kind: EffectKind, t: number) => void;
}

export function EffectsLane({
  clip,
  width,
  rows,
  pps,
  xOf,
  windows,
  zoomSelected,
  actions,
}: {
  clip: HighlightClipItem;
  /** The clip block's width, pixels. */
  width: number;
  /** How many rows the lane has (the same on every clip, so the lanes line up). */
  rows: number;
  pps: number;
  /** Where source second `t` is on the clip's block, pixels. */
  xOf: (t: number) => number;
  /** Each held frame's stretch on the block, rendered seconds. */
  windows: { drawing: ClipDrawing; from: number; to: number }[];
  zoomSelected: string | null;
  actions: EffectsLaneActions;
}) {
  const placed = laneRows(clipLaneSpans(clip), rows);
  const top = (id: string) => ROW_GAP + (placed.get(id) ?? 0) * (EFFECT_ROW_H + ROW_GAP);
  const [hover, setHover] = useState<number | null>(null);
  const [menu, setMenu] = useState<number | null>(null);
  /** The source second at `x` pixels on the block: the inverse of xOf, by halving. */
  const tOf = (x: number) => {
    let lo = clip.in;
    let hi = clip.out;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (xOf(mid) < x) lo = mid;
      else hi = mid;
    }
    return Math.round(((lo + hi) / 2) * 1000) / 1000;
  };
  const plusAt = menu ?? hover;
  const empty = (clip.slows?.length ?? 0) + (clip.drawings?.length ?? 0) + (clip.zooms?.length ?? 0) === 0;
  return (
    <div
      className="group/lane relative shrink-0 rounded bg-fill-1/70"
      style={{ width, height: effectsLaneHeight(rows), marginTop: 4 }}
      onPointerMove={(e) => {
        const over = e.target as Element;
        // On the + itself it stays put; over an effect there is no +.
        if (over.closest("[data-effects-add]") || menu !== null) return;
        if (over.closest("[data-effect]")) {
          setHover(null);
          return;
        }
        setHover(e.clientX - e.currentTarget.getBoundingClientRect().left);
      }}
      onPointerLeave={() => menu === null && setHover(null)}
      data-effects-lane={clip.id}
    >
      {empty && width > 90 && plusAt === null && (
        <span className="pointer-events-none absolute top-1/2 left-1.5 -translate-y-1/2 text-[10px] text-muted-foreground/70 opacity-0 transition-opacity duration-100 group-hover/lane:opacity-100">Effects</span>
      )}
      {(clip.slows ?? []).map((s) => (
        <SlowBlock key={s.id} slow={s} clip={clip} pps={pps} xOf={xOf} tOf={tOf} top={top(s.id)} actions={actions} />
      ))}
      {windows.map((wd) => (
        <FreezeBlock key={wd.drawing.id} drawing={wd.drawing} clip={clip} pps={pps} xOf={xOf} tOf={tOf} left={wd.from * pps} width={(wd.to - wd.from) * pps} top={top(wd.drawing.id)} actions={actions} />
      ))}
      {(clip.zooms ?? []).map((z) => (
        <ZoomBlock key={z.id} zoom={z} clip={clip} pps={pps} xOf={xOf} tOf={tOf} top={top(z.id)} selected={zoomSelected === z.id} actions={actions} />
      ))}
      {plusAt !== null && (
        <DropdownMenu open={menu !== null} onOpenChange={(open) => setMenu(open ? (hover ?? 0) : null)}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Add an effect here"
              className="absolute top-1/2 z-10 flex size-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-foreground text-background shadow"
              style={{ left: Math.min(width - 8, Math.max(8, plusAt)) }}
              onPointerDown={(e) => e.stopPropagation()}
              data-effects-add
            >
              <Plus className="size-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom">
            <DropdownMenuItem onSelect={() => actions.onAdd(clip.id, "slow", tOf(plusAt))}><Snail />Slow motion here</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.onAdd(clip.id, "freeze", tOf(plusAt))}><Pause />Freeze and draw here</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.onAdd(clip.id, "zoom", tOf(plusAt))}><ZoomIn />Zoom here</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** A drag of `dx` pixels in the clip's own seconds, from the dragged end: the screen is uneven over slowed stretches. */
const unevenDelta = (xOf: (t: number) => number, tOf: (x: number) => number) => (mode: "move" | "start" | "end", base: [number, number], dx: number) => {
  const from = mode === "end" ? base[1] : base[0];
  return tOf(xOf(from) + dx) - from;
};

const BLOCK = "absolute flex cursor-grab touch-none items-center overflow-hidden rounded-sm px-1 text-[10px] font-semibold text-black active:cursor-grabbing";

function Edges({ handlers, mode, selected, label }: {
  handlers: (mode: "start" | "end") => Record<string, unknown>;
  mode: string | undefined;
  selected: boolean;
  label: string;
}) {
  return (
    <>
      {(["start", "end"] as const).map((edge) => (
        <span
          key={edge}
          role="slider"
          aria-label={`${edge === "start" ? "Start" : "End"} of the ${label}`}
          tabIndex={-1}
          {...handlers(edge)}
          className={cn(
            "absolute inset-y-0 w-1.5 cursor-ew-resize touch-none bg-black/25 opacity-0 transition-opacity duration-100 group-hover/effect:opacity-100",
            edge === "start" ? "left-0" : "right-0",
            (selected || mode === edge) && "opacity-100",
          )}
          data-effect-edge={edge}
        />
      ))}
    </>
  );
}

function SlowBlock({ slow, clip, pps, xOf, tOf, top, actions }: { slow: SlowSection; clip: HighlightClipItem; pps: number; xOf: (t: number) => number; tOf: (x: number) => number; top: number; actions: EffectsLaneActions }) {
  const slows = clip.slows ?? [];
  const room = slowRoom(slows, slow, clip.in, clip.out);
  const drag = useBlockDrag({
    range: [slow.t, slow.t + slow.length],
    pxPerSecond: pps / slow.rate,
    bounds: { min: room.min, max: room.max, minLength: SLOW_MIN_LENGTH },
    // Its own end stretches at its speed; moved whole, it travels over the clip's footage as it is now.
    deltaOf: (mode, base, dx) => (mode === "end" ? dx / (pps / slow.rate) : unevenDelta(xOf, tOf)(mode, base, dx)),
    onCommit: ([a, b]) => {
      const moved = { ...slow, t: a };
      actions.onSlows(clip.id, slows.map((x) => (x.id === slow.id ? { ...moved, length: clampSlowLength(slows, moved, b - a, clip.in, clip.out) } : x)));
    },
    onClick: () => actions.onSlowClick(clip.id, slow.id),
  });
  const [a, b] = drag.shown;
  const left = drag.live ? xOf(slow.t) + (a - slow.t) * (pps / slow.rate) : xOf(a);
  const w = Math.max(6, drag.live ? ((b - a) / slow.rate) * pps : xOf(b) - xOf(a));
  const label = slow.rate === 0.5 ? "½×" : "¼×";
  return (
    <div
      role="button"
      tabIndex={-1}
      aria-label={`Slow motion ${label}, ${formatLength(b - a)}`}
      {...drag.handlers("move")}
      className={cn(BLOCK, "group/effect bg-amber-400/90")}
      style={{ left, width: w, top, height: EFFECT_ROW_H }}
      data-effect="slow"
      title="Slow motion: drag to move it, drag an end to change its length"
    >
      <span className="pointer-events-none truncate">{w > 52 ? `Slow ${label}` : label}</span>
      <Edges handlers={drag.handlers} mode={drag.live?.mode} selected={false} label="slow motion" />
    </div>
  );
}

function FreezeBlock({ drawing, clip, pps, xOf, tOf, left, width, top, actions }: { drawing: ClipDrawing; clip: HighlightClipItem; pps: number; xOf: (t: number) => number; tOf: (x: number) => number; left: number; width: number; top: number; actions: EffectsLaneActions }) {
  const drag = useBlockDrag({
    range: [drawing.t, drawing.t],
    pxPerSecond: pps,
    bounds: { min: clip.in, max: clip.out, minLength: 0 },
    deltaOf: unevenDelta(xOf, tOf),
    onCommit: ([t]) => actions.onFreezeMove(clip.id, { ...drawing, t }),
    onClick: () => actions.onFreezeOpen(clip.id, drawing),
  });
  const x = drag.live ? left + xOf(drag.shown[0]) - xOf(drawing.t) : left;
  return (
    <div
      role="button"
      tabIndex={-1}
      aria-label={`Freeze frame, ${formatLength(drawing.hold)}`}
      {...drag.handlers("move")}
      className={cn(BLOCK, "bg-sky-400/90")}
      style={{ left: x, width: Math.max(8, width), top, height: EFFECT_ROW_H }}
      data-effect="freeze"
      title="Freeze frame: drag to move it, click to change the drawing"
    >
      <span className="pointer-events-none truncate">{width > 44 ? "Freeze" : "❚❚"}</span>
    </div>
  );
}

function ZoomBlock({ zoom, clip, pps, xOf, tOf, top, selected, actions }: { zoom: ZoomSection; clip: HighlightClipItem; pps: number; xOf: (t: number) => number; tOf: (x: number) => number; top: number; selected: boolean; actions: EffectsLaneActions }) {
  const room = freeRoom(clip.zooms ?? [], (zoom.from + zoom.to) / 2, { start: clip.in, end: clip.out }, zoom.id) ?? [clip.in, clip.out];
  const drag = useBlockDrag({
    range: [zoom.from, zoom.to],
    pxPerSecond: pps,
    bounds: { min: room[0], max: room[1], minLength: MIN_ZOOM_SECONDS },
    deltaOf: unevenDelta(xOf, tOf),
    onCommit: ([from, to]) => actions.onZoom(clip.id, { ...zoom, from, to }),
    onClick: () => actions.onZoomSelect(clip.id, zoom.id),
  });
  const [a, b] = drag.shown;
  const left = xOf(a);
  const w = Math.max(6, xOf(b) - left);
  return (
    <div
      role="button"
      tabIndex={-1}
      aria-label={`Zoom ${zoom.scale}×, ${formatLength(b - a)}`}
      aria-pressed={selected}
      {...drag.handlers("move")}
      className={cn(BLOCK, "group/effect bg-indigo-400/90", selected && "ring-2 ring-foreground")}
      style={{ left, width: w, top, height: EFFECT_ROW_H }}
      data-effect="zoom"
      data-zoom-id={zoom.id}
      title="Zoom: drag to move it, drag an end to change its length, click to aim it"
    >
      <span className="pointer-events-none truncate">{w > 52 ? `Zoom ${zoom.scale}×` : "⊕"}</span>
      <Edges handlers={drag.handlers} mode={drag.live?.mode} selected={selected} label="zoom" />
    </div>
  );
}
