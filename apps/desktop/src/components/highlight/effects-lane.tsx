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
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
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

export const EFFECT_ROW_H = 20;
const ROW_GAP = 3;
/** The + keeps this far from any block, pixels: an end being reached for is never covered. */
const PLUS_CLEAR = 18;
/** The pointer rests this long on the empty lane before the + shows, ms: passing over it shows nothing. */
const PLUS_DWELL = 160;

/** How tall a lane of `rows` rows is, pixels. */
export const effectsLaneHeight = (rows: number) => Math.max(1, rows) * (EFFECT_ROW_H + ROW_GAP) + ROW_GAP;

export type EffectKind = "slow" | "freeze" | "zoom";

export interface EffectsLaneActions {
  onSlows: (clipId: string, slows: SlowSection[]) => void;
  onSlowClick: (clipId: string, slowId: string) => void;
  onFreezeMove: (clipId: string, drawing: ClipDrawing) => void;
  /** A held frame selected (one click). */
  onFreezeOpen: (clipId: string, drawing: ClipDrawing) => void;
  /** A held frame's drawing opened (a double-click). */
  onFreezeEdit: (clipId: string, drawing: ClipDrawing) => void;
  onZoom: (clipId: string, zoom: ZoomSection) => void;
  onZoomSelect: (clipId: string, zoomId: string) => void;
  /** A new effect at source second `t`. */
  onAdd: (clipId: string, kind: EffectKind, t: number) => void;
  /** The frame at source second `t` in the preview, while an effect's end (or the whole of it) is dragged. */
  onPeek: (clipId: string, t: number) => void;
  /** A drag is over: the playhead stays on the frame it showed last. */
  onPeekEnd: (clipId: string, t: number) => void;
}

/** What a dragged block shows in the preview: the end being dragged, or its start when it moves whole. */
const peekAt = (mode: "move" | "start" | "end", range: [number, number]) => (mode === "end" ? range[1] - 0.04 : range[0]);

export function EffectsLane({
  clip,
  width,
  rows,
  pps,
  xOf,
  windows,
  selectedEffect,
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
  /** The effect selected on its own, by id. */
  selectedEffect: string | null;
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
  // Where the blocks are on the lane, pixels: the + stays clear of all of them.
  const taken: [number, number][] = [
    ...(clip.slows ?? []).map((sl) => [xOf(sl.t), xOf(sl.t + sl.length)] as [number, number]),
    ...windows.map((wd) => [wd.from * pps, wd.to * pps] as [number, number]),
    ...(clip.zooms ?? []).map((z) => [xOf(z.from), xOf(z.to)] as [number, number]),
  ];
  const clear = (x: number) => x >= 10 && x <= width - 10 && taken.every(([l, r]) => x < l - PLUS_CLEAR || x > r + PLUS_CLEAR);
  const dwell = useRef<number | null>(null);
  const pending = useRef<number | null>(null);
  const hide = () => {
    if (dwell.current !== null) window.clearTimeout(dwell.current);
    dwell.current = null;
    pending.current = null;
    setHover(null);
  };
  useEffect(() => () => {
    if (dwell.current !== null) window.clearTimeout(dwell.current);
  }, []);
  const plusAt = menu ?? hover;
  return (
    <div
      className="relative shrink-0"
      style={{ width, height: effectsLaneHeight(rows) }}
      onPointerMove={(e) => {
        if (menu !== null) return;
        const over = e.target as Element;
        // On the + itself it stays put.
        if (over.closest("[data-effects-add]")) return;
        const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
        // Nothing while a button is held (a drag), over a block, or near one.
        if (e.buttons !== 0 || over.closest("[data-effect]") || !clear(x)) {
          hide();
          return;
        }
        if (hover !== null) {
          setHover(x);
          return;
        }
        pending.current = x;
        if (dwell.current === null) {
          dwell.current = window.setTimeout(() => {
            dwell.current = null;
            if (pending.current !== null) setHover(pending.current);
          }, PLUS_DWELL);
        }
      }}
      onPointerDown={() => menu === null && hide()}
      onPointerLeave={() => menu === null && hide()}
      data-effects-lane={clip.id}
    >
      {(clip.slows ?? []).map((s) => (
        <SlowBlock key={s.id} slow={s} clip={clip} pps={pps} xOf={xOf} tOf={tOf} top={top(s.id)} selected={selectedEffect === s.id} actions={actions} />
      ))}
      {windows.map((wd) => (
        <FreezeBlock key={wd.drawing.id} drawing={wd.drawing} clip={clip} pps={pps} xOf={xOf} tOf={tOf} left={wd.from * pps} width={(wd.to - wd.from) * pps} top={top(wd.drawing.id)} selected={selectedEffect === wd.drawing.id} actions={actions} />
      ))}
      {(clip.zooms ?? []).map((z) => (
        <ZoomBlock key={z.id} zoom={z} clip={clip} pps={pps} xOf={xOf} tOf={tOf} top={top(z.id)} selected={selectedEffect === z.id} actions={actions} />
      ))}
      <AnimatePresence>
      {plusAt !== null && (
        // Not modal: if the lane changes under it, the page is never left ignoring clicks.
        <DropdownMenu modal={false} open={menu !== null} onOpenChange={(open) => {
          setMenu(open ? (hover ?? 0) : null);
          if (!open) hide();
        }}>
          <DropdownMenuTrigger asChild>
            <motion.button
              type="button"
              aria-label="Add an effect here"
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={{ duration: 0.12 }}
              className="absolute top-1/2 z-10 -mt-[9px] -ml-[9px] flex size-[18px] items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md ring-2 ring-background outline-none"
              style={{ left: plusAt }}
              onPointerDown={(e) => e.stopPropagation()}
              data-effects-add
            >
              <Plus className="size-3" strokeWidth={2.5} />
            </motion.button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom">
            <DropdownMenuItem onSelect={() => actions.onAdd(clip.id, "slow", tOf(plusAt))}><Snail />Slow motion here</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.onAdd(clip.id, "freeze", tOf(plusAt))}><Pause />Freeze and draw here</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.onAdd(clip.id, "zoom", tOf(plusAt))}><ZoomIn />Zoom here</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      </AnimatePresence>
    </div>
  );
}

/** A drag of `dx` pixels in the clip's own seconds, from the dragged end: the screen is uneven over slowed stretches. */
const unevenDelta = (xOf: (t: number) => number, tOf: (x: number) => number) => (mode: "move" | "start" | "end", base: [number, number], dx: number) => {
  const from = mode === "end" ? base[1] : base[0];
  return tOf(xOf(from) + dx) - from;
};

/** Every effect is the same chip: tinted with its colour, an icon and a name, filled solid when selected. */
const BLOCK =
  "group/effect absolute flex cursor-grab touch-none items-center gap-1 overflow-hidden rounded-md border px-1.5 text-[10.5px] leading-none font-medium transition-[background-color,box-shadow] duration-100 active:cursor-grabbing";
const TONES = {
  slow: "border-amber-500/55 bg-amber-400/20 text-amber-800 hover:bg-amber-400/30 dark:text-amber-200",
  freeze: "border-sky-500/55 bg-sky-400/20 text-sky-800 hover:bg-sky-400/30 dark:text-sky-200",
  zoom: "border-indigo-500/55 bg-indigo-400/20 text-indigo-800 hover:bg-indigo-400/30 dark:text-indigo-200",
  slowOn: "border-amber-500 bg-amber-500 text-white shadow-sm",
  freezeOn: "border-sky-500 bg-sky-500 text-white shadow-sm",
  zoomOn: "border-indigo-500 bg-indigo-500 text-white shadow-sm",
} as const;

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
            "absolute inset-y-0 flex w-2 cursor-ew-resize touch-none items-center justify-center opacity-0 transition-opacity duration-100 group-hover/effect:opacity-100",
            edge === "start" ? "left-0" : "right-0",
            (selected || mode === edge) && "opacity-100",
          )}
          data-effect-edge={edge}
        >
          <span className="h-2.5 w-[3px] rounded-full bg-current opacity-60" />
        </span>
      ))}
    </>
  );
}

function SlowBlock({ slow, clip, pps, xOf, tOf, top, selected, actions }: { slow: SlowSection; clip: HighlightClipItem; pps: number; xOf: (t: number) => number; tOf: (x: number) => number; top: number; selected: boolean; actions: EffectsLaneActions }) {
  const slows = clip.slows ?? [];
  const room = slowRoom(slows, slow, clip.in, clip.out);
  const drag = useBlockDrag({
    range: [slow.t, slow.t + slow.length],
    pxPerSecond: pps / slow.rate,
    bounds: { min: room.min, max: room.max, minLength: SLOW_MIN_LENGTH },
    // Its own end stretches at its speed; moved whole, it travels over the clip's footage as it is now.
    deltaOf: (mode, base, dx) => (mode === "end" ? dx / (pps / slow.rate) : unevenDelta(xOf, tOf)(mode, base, dx)),
    onLive: (l) => actions.onPeek(clip.id, peekAt(l.mode, l.range)),
    onCommit: ([a, b], mode) => {
      actions.onPeekEnd(clip.id, peekAt(mode, [a, b]));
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
      aria-pressed={selected}
      className={cn(BLOCK, selected ? TONES.slowOn : TONES.slow)}
      style={{ left, width: w, top, height: EFFECT_ROW_H }}
      data-effect="slow"
      title="Slow motion: drag to move it, drag an end to change its length"
    >
      {w > 34 && <Snail className="pointer-events-none size-3 shrink-0" />}
      <span className="pointer-events-none truncate">{w > 70 ? `Slow ${label}` : label}</span>
      <Edges handlers={drag.handlers} mode={drag.live?.mode} selected={selected} label="slow motion" />
    </div>
  );
}

function FreezeBlock({ drawing, clip, pps, xOf, tOf, left, width, top, selected, actions }: { drawing: ClipDrawing; clip: HighlightClipItem; pps: number; xOf: (t: number) => number; tOf: (x: number) => number; left: number; width: number; top: number; selected: boolean; actions: EffectsLaneActions }) {
  const drag = useBlockDrag({
    range: [drawing.t, drawing.t],
    pxPerSecond: pps,
    bounds: { min: clip.in, max: clip.out, minLength: 0 },
    deltaOf: unevenDelta(xOf, tOf),
    onLive: (l) => actions.onPeek(clip.id, l.range[0]),
    onCommit: ([t]) => {
      actions.onPeekEnd(clip.id, t);
      actions.onFreezeMove(clip.id, { ...drawing, t });
    },
    onClick: () => actions.onFreezeOpen(clip.id, drawing),
  });
  const x = drag.live ? left + xOf(drag.shown[0]) - xOf(drawing.t) : left;
  return (
    <div
      role="button"
      tabIndex={-1}
      aria-label={`Freeze frame, ${formatLength(drawing.hold)}`}
      {...drag.handlers("move")}
      aria-pressed={selected}
      onDoubleClick={() => actions.onFreezeEdit(clip.id, drawing)}
      className={cn(BLOCK, selected ? TONES.freezeOn : TONES.freeze)}
      style={{ left: x, width: Math.max(14, width), top, height: EFFECT_ROW_H }}
      data-effect="freeze"
      title="Freeze frame: drag to move it, double-click to change the drawing"
    >
      <Pause className="pointer-events-none size-3 shrink-0" />
      {width > 58 && <span className="pointer-events-none truncate">Freeze</span>}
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
    onLive: (l) => actions.onPeek(clip.id, peekAt(l.mode, l.range)),
    onCommit: ([from, to], mode) => {
      actions.onZoom(clip.id, { ...zoom, from, to });
      actions.onPeekEnd(clip.id, peekAt(mode, [from, to]));
    },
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
      className={cn(BLOCK, selected ? TONES.zoomOn : TONES.zoom)}
      style={{ left, width: w, top, height: EFFECT_ROW_H }}
      data-effect="zoom"
      data-zoom-id={zoom.id}
      title="Zoom: drag to move it, drag an end to change its length, click to aim it"
    >
      {w > 34 && <ZoomIn className="pointer-events-none size-3 shrink-0" />}
      <span className="pointer-events-none truncate">{w > 70 ? `Zoom ${zoom.scale}×` : `${zoom.scale}×`}</span>
      <Edges handlers={drag.handlers} mode={drag.live?.mode} selected={selected} label="zoom" />
    </div>
  );
}
