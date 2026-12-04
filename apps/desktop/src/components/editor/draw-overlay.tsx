/**
 * Drawing on the frame: the layer over the footage while the editor is in
 * draw mode. A click with Spotlight places one, a drag with Arrow draws one,
 * clicks with Zone tie players together one by one, a drag with Wall puts
 * one up, a drag with Vision from a player's feet shows where they look, a click with Text opens a field (a double click on a name plate the game's players); a click on a shape selects it (drag to
 * move, drag a handle to resize, move an end or bend), Delete removes it.
 * Points are fractions of the 16:9 frame inside the stage, like every
 * player's. Divs and inline SVG only: nothing canvas-backed may sit over
 * the editor's video. Its own key scope (like trim's) keeps the editor's
 * keys quiet: T is not trim here, and Backspace never takes the clip.
 */
import { useEffect, useId, useRef, useState } from "react";
import {
  arrowPolyline,
  hitTest,
  labelText,
  LABEL_MAX_CHARS,
  floorEllipse,
  mapPoints,
  plateText,
  standingAt,
  standingRadius,
  visionEdge,
  visionSpreadAt,
  SPOTLIGHT_ASPECT,
  SPOTLIGHT_DEFAULT_R,
  spotlightEllipse,
  RING_FLAT,
  WALL_DEFAULT_H,
  ZONE_MAX_POINTS,
  zonePoints,
  type ArrowKind,
  type DrawingPoint,
  type DrawingShape,
} from "@scoutable/shared/lib/clip-drawing";
import type { League } from "@scoutable/shared/types/league";
import type { StoredMatch } from "@/types/match";
import { loadCardFonts } from "@/lib/card-painter";
import { useReducedMotionSafe } from "@/lib/motion";
import { useHotkeys, useKeyScope } from "@/lib/key-scope";
import { DrawingLabels, DrawingShapes, type Frame } from "@/components/player/drawing-svg";
import { useFrameBox } from "@/components/player/frame-box";
import { PopoverAnchor } from "@/components/ui/popover";
import { NamePicker } from "./name-picker";
import type { DrawSession, DrawTool } from "./use-draw-session";

type Handle = "size" | "r" | "flat" | "h" | "spread" | `p${number}` | "from" | "to" | "bend";
type Drag =
  | { mode: "move"; id: string; start: DrawingPoint; orig: DrawingShape; snapshot: DrawingShape[] }
  | { mode: "handle"; id: string; handle: Handle; start: DrawingPoint; snapshot: DrawingShape[] }
  | { mode: "new-wall"; from: DrawingPoint; to: DrawingPoint }
  | { mode: "new-vision"; from: DrawingPoint; to: DrawingPoint }
  | { mode: "new-arrow"; from: DrawingPoint; to: DrawingPoint };

const TOOL_KEYS: Record<string, DrawTool> = { KeyS: "spotlight", KeyA: "arrow", KeyZ: "zone", KeyW: "wall", KeyV: "vision", KeyT: "text" };
const ARROW_KEYS: Record<string, ArrowKind> = { Digit1: "cut", Digit2: "pass", Digit3: "screen", Digit4: "dribble" };
/** Pixels of slack around thin shapes when picking them. */
const PICK = 4;
const HANDLE_R = 6;

function Selection({ shape, frame }: { shape: DrawingShape; frame: Frame }) {
  const handle = (name: Handle, x: number, y: number, hollow = false) => (
    <circle
      key={name}
      data-handle={name}
      cx={x}
      cy={y}
      r={hollow ? HANDLE_R - 1 : HANDLE_R}
      fill={hollow ? "rgba(255,255,255,0.35)" : "#fff"}
      stroke={hollow ? "#fff" : "rgba(0,0,0,0.6)"}
      strokeWidth={1.5}
      style={{ pointerEvents: "all", cursor: name === "r" ? "nwse-resize" : name === "flat" || name === "h" ? "ns-resize" : "grab" }}
    />
  );
  return (
    <svg
      width={frame.width}
      height={frame.height}
      viewBox={`0 0 ${frame.width} ${frame.height}`}
      className="pointer-events-none absolute inset-0 overflow-visible"
      aria-hidden
    >
      {shape.kind === "spotlight" &&
        (() => {
          if (shape.look) {
            const pool = floorEllipse(shape, frame);
            return (
              <>
                <ellipse cx={pool.cx} cy={pool.cy} rx={pool.rx + 4} ry={pool.ry + 4} fill="none" stroke="#fff" strokeWidth={1.5} strokeDasharray="5 4" />
                {handle("r", pool.cx + pool.rx, pool.cy)}
                {shape.look === "ring" && handle("flat", pool.cx, pool.cy + pool.ry, true)}
              </>
            );
          }
          const e = spotlightEllipse(shape, frame);
          return (
            <>
              <ellipse cx={e.cx} cy={e.cy} rx={e.rx} ry={e.ry} fill="none" stroke="#fff" strokeWidth={1.5} strokeDasharray="5 4" />
              {handle("r", e.cx + e.rx * Math.SQRT1_2, e.cy + e.ry * Math.SQRT1_2)}
            </>
          );
        })()}
      {shape.kind === "zone" && zonePoints(shape).map((q, i) => handle(`p${i}`, q.x * frame.width, q.y * frame.height))}
      {shape.kind === "wall" && (
        <>
          {handle("h", ((shape.at.x + shape.to.x) / 2) * frame.width, ((shape.at.y + shape.to.y) / 2 - shape.h) * frame.height, true)}
          {handle("from", shape.at.x * frame.width, shape.at.y * frame.height)}
          {handle("to", shape.to.x * frame.width, shape.to.y * frame.height)}
        </>
      )}
      {shape.kind === "vision" &&
        (() => {
          const edge = visionEdge(shape, frame);
          return (
            <>
              {handle("spread", edge.x, edge.y, true)}
              {handle("from", shape.at.x * frame.width, shape.at.y * frame.height)}
              {handle("to", shape.to.x * frame.width, shape.to.y * frame.height)}
            </>
          );
        })()}
      {shape.kind === "arrow" &&
        (() => {
          const pts = arrowPolyline(shape, frame);
          const a = pts[0];
          const b = pts[pts.length - 1];
          const mid = pts.length > 2 ? pts[Math.floor(pts.length / 2)] : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          return (
            <>
              {handle("bend", mid.x, mid.y, true)}
              {handle("from", a.x, a.y)}
              {handle("to", b.x, b.y)}
            </>
          );
        })()}
    </svg>
  );
}

export function DrawOverlay({
  session,
  match,
  eventId,
  leagues,
  onAdd,
  onUpdate,
  onRecord,
  onRemove,
  onSelect,
  onUndo,
  onRedo,
  onTool,
  onArrowKind,
  onDone,
}: {
  session: DrawSession;
  /** The clip's game and play: whose names there are to pick from. */
  match: StoredMatch | undefined;
  eventId: number | null;
  leagues: League[];
  onAdd: (shape: DrawingShape) => void;
  onUpdate: (id: string, patch: Partial<DrawingShape>, opts?: { drag?: DrawingShape[] }) => void;
  onRecord: (snapshot: DrawingShape[]) => void;
  onRemove: (id: string) => void;
  onSelect: (id: string | null) => void;
  onUndo: () => void;
  onRedo: () => void;
  onTool: (tool: DrawTool) => void;
  onArrowKind: (kind: ArrowKind) => void;
  onDone: () => void;
}) {
  const [ref, frame] = useFrameBox();
  const boxRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const reduced = useReducedMotionSafe();
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [text, setText] = useState<{ at: DrawingPoint; value: string; editId?: string } | null>(null);
  const textRef = useRef(text);
  // The name plate being given another player.
  const [naming, setNaming] = useState<{ at: DrawingPoint; editId: string } | null>(null);
  const [hover, setHover] = useState(false);
  const shapes = session.drawing.shapes;
  const selected = shapes.find((s) => s.id === session.selectedId) ?? null;
  // A spotlight, a zone and a wall are picked only with their own tool: with
  // another the press starts on the player under them (their handles still work).
  const pick = (p: DrawingPoint, f: Frame) =>
    hitTest(shapes, p, f, PICK, { spotlights: session.tool === "spotlight", zones: session.tool === "zone", walls: session.tool === "wall", visions: session.tool === "vision" });

  // The zone being clicked together: its first player waits here, and from
  // the second on it is a shape of the drawing (so Done or ⌘Z never lose it)
  // that takes the next clicks until it is finished.
  const [zoneStart, setZoneStart] = useState<DrawingPoint | null>(null);
  const [openZoneId, setOpenZoneId] = useState<string | null>(null);
  const [pointer, setPointer] = useState<DrawingPoint | null>(null);
  const openZone = shapes.find((s): s is Extract<DrawingShape, { kind: "zone" }> => s.kind === "zone" && s.id === openZoneId) ?? null;
  const zoneOpen = session.tool === "zone" && (!!zoneStart || !!openZone);
  const finishZone = () => {
    setZoneStart(null);
    setOpenZoneId(null);
    setPointer(null);
  };
  useEffect(finishZone, [session.tool]);

  /** A press while a zone is open: its next player, or its end when it lands on one it has. */
  function zonePress(p: DrawingPoint, f: Frame) {
    const has = openZone ? zonePoints(openZone) : zoneStart ? [zoneStart] : [];
    if (has.some((q) => Math.hypot((q.x - p.x) * f.width, (q.y - p.y) * f.height) <= 0.03 * f.height + PICK)) {
      finishZone();
    } else if (openZone) {
      onUpdate(openZone.id, { more: [...openZone.more, p] });
      if (has.length + 1 >= ZONE_MAX_POINTS) finishZone();
    } else if (zoneStart) {
      const id = crypto.randomUUID();
      onAdd({ kind: "zone", id, at: zoneStart, more: [p], color: session.color });
      setZoneStart(null);
      setOpenZoneId(id);
    }
  }

  useEffect(() => {
    void loadCardFonts().catch(() => {});
  }, []);

  const setDragState = (d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  };
  const setTextState = (t: typeof text) => {
    textRef.current = t;
    setText(t);
  };

  useKeyScope("draw", true);
  useHotkeys("draw", (e) => {
    const onButton = e.target instanceof Element && !!e.target.closest("button");
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) onRedo();
      else onUndo();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.code) {
      case "Escape":
        e.preventDefault();
        if (zoneOpen) finishZone();
        else onDone();
        return;
      case "Enter":
      case "NumpadEnter":
        if (zoneOpen) {
          e.preventDefault();
          finishZone();
          return;
        }
        if (onButton) return;
        e.preventDefault();
        onDone();
        return;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        if (session.selectedId) onRemove(session.selectedId);
        return;
      case "Space":
        if (onButton) return;
        e.preventDefault();
        return;
      default:
        if (e.shiftKey) return;
        if (TOOL_KEYS[e.code]) {
          e.preventDefault();
          onTool(TOOL_KEYS[e.code]);
        } else if (ARROW_KEYS[e.code]) {
          e.preventDefault();
          onArrowKind(ARROW_KEYS[e.code]);
        }
    }
  });

  const toPoint = (e: { clientX: number; clientY: number }): DrawingPoint => {
    const r = boxRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  function commitText() {
    const t = textRef.current;
    setTextState(null);
    if (!t) return;
    const value = labelText(t.value);
    if (t.editId) {
      if (value) onUpdate(t.editId, { text: value });
      else onRemove(t.editId);
    } else if (value) {
      onAdd({ kind: "text", id: crypto.randomUUID(), at: t.at, text: value, color: session.color });
    }
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !frame) return;
    e.stopPropagation();
    if (textRef.current) {
      commitText();
      return;
    }
    if (naming) {
      setNaming(null);
      return;
    }
    const p = toPoint(e);
    if (zoneOpen) {
      zonePress(p, frame);
      return;
    }
    const handle = (e.target as Element).getAttribute?.("data-handle") as Handle | null;
    if (handle && selected) {
      setDragState({ mode: "handle", id: selected.id, handle, start: p, snapshot: shapes });
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const hit = pick(p, frame);
    if (hit) {
      onSelect(hit.id);
      setDragState({ mode: "move", id: hit.id, start: p, orig: hit, snapshot: shapes });
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (session.tool === "spotlight") {
      const id = crypto.randomUUID();
      onAdd(
        session.look === "ring"
          ? { kind: "spotlight", id, ...standingAt(p, SPOTLIGHT_DEFAULT_R), look: "ring", color: session.color, flat: session.ringFlat }
          : session.look === "lamp"
            ? { kind: "spotlight", id, ...standingAt(p, SPOTLIGHT_DEFAULT_R), look: "lamp" }
            : { kind: "spotlight", id, at: p, r: SPOTLIGHT_DEFAULT_R },
      );
      return;
    }
    onSelect(null);
    if (session.tool === "text") {
      // The mouse events that follow this press would focus nothing and blur the new field.
      e.preventDefault();
      setTextState({ at: p, value: "" });
      return;
    }
    if (session.tool === "zone") {
      setZoneStart(p);
      return;
    }
    setDragState({ mode: session.tool === "wall" ? "new-wall" : session.tool === "vision" ? "new-vision" : "new-arrow", from: p, to: p });
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!frame) return;
    const d = dragRef.current;
    const p = toPoint(e);
    if (!d) {
      if (zoneOpen) {
        setPointer(p);
        if (hover) setHover(false);
        return;
      }
      const over = !!pick(p, frame);
      if (over !== hover) setHover(over);
      return;
    }
    if (d.mode === "new-arrow" || d.mode === "new-wall" || d.mode === "new-vision") {
      setDragState({ ...d, to: p });
      return;
    }
    if (d.mode === "move") {
      const dx = p.x - d.start.x;
      const dy = p.y - d.start.y;
      const shift = (q: DrawingPoint) => ({ x: q.x + dx, y: q.y + dy });
      onUpdate(d.id, mapPoints(d.orig, shift), { drag: d.snapshot });
      return;
    }
    const s = shapes.find((x) => x.id === d.id);
    if (!s) return;
    const P = { x: p.x * frame.width, y: p.y * frame.height };
    if (s.kind === "text" && d.handle === "size") {
      // It grows about its middle, so the corner follows the pointer.
      const before = d.snapshot.find((x) => x.id === s.id);
      const mid = before?.kind === "text" ? before.at : s.at;
      const reach = (q: DrawingPoint) => Math.hypot((q.x - mid.x) * frame.width, (q.y - mid.y) * frame.height);
      const scale = before?.kind === "text" ? (before.scale ?? 1) : 1;
      onUpdate(s.id, { scale: (scale * reach(p)) / Math.max(1, reach(d.start)) }, { drag: d.snapshot });
    } else if (s.kind === "spotlight" && d.handle === "flat") {
      const floor = floorEllipse(s, frame);
      onUpdate(s.id, { flat: Math.abs(P.y - floor.cy) / floor.rx }, { drag: d.snapshot });
    } else if (s.kind === "spotlight" && s.look && d.handle === "r") {
      // It stays where the player stands while its size changes.
      const reach = Math.abs(P.x - s.at.x * frame.width);
      onUpdate(s.id, standingAt({ x: s.at.x, y: s.at.y + s.r }, standingRadius(s.look, reach, frame)), { drag: d.snapshot });
    } else if (s.kind === "spotlight" && d.handle === "r") {
      const ry = Math.hypot((P.x - s.at.x * frame.width) / SPOTLIGHT_ASPECT, P.y - s.at.y * frame.height);
      onUpdate(s.id, { r: ry / frame.height }, { drag: d.snapshot });
    } else if (s.kind === "zone" && d.handle.startsWith("p")) {
      const [at, ...more] = zonePoints(s).map((q, i) => (i === Number(d.handle.slice(1)) ? p : q));
      onUpdate(s.id, { at, more }, { drag: d.snapshot });
    } else if (s.kind === "vision" && d.handle === "spread") {
      onUpdate(s.id, { spread: visionSpreadAt(s, P, frame) }, { drag: d.snapshot });
    } else if (s.kind === "vision" && (d.handle === "from" || d.handle === "to")) {
      onUpdate(s.id, d.handle === "from" ? { at: p } : { to: p }, { drag: d.snapshot });
    } else if (s.kind === "wall" && d.handle === "h") {
      onUpdate(s.id, { h: (s.at.y + s.to.y) / 2 - p.y }, { drag: d.snapshot });
    } else if (s.kind === "wall" && (d.handle === "from" || d.handle === "to")) {
      onUpdate(s.id, d.handle === "from" ? { at: p } : { to: p }, { drag: d.snapshot });
    } else if (s.kind === "arrow" && (d.handle === "from" || d.handle === "to")) {
      onUpdate(s.id, { [d.handle]: p }, { drag: d.snapshot });
    } else if (s.kind === "arrow" && d.handle === "bend") {
      const A = { x: s.from.x * frame.width, y: s.from.y * frame.height };
      const B = { x: s.to.x * frame.width, y: s.to.y * frame.height };
      const len = Math.hypot(B.x - A.x, B.y - A.y);
      if (len < 1) return;
      const n = { x: (B.y - A.y) / len, y: -(B.x - A.x) / len };
      // The curve's middle is M + bend·len/2 along the normal (clip-drawing.ts).
      let bend = (2 * ((P.x - (A.x + B.x) / 2) * n.x + (P.y - (A.y + B.y) / 2) * n.y)) / len;
      if (Math.abs(bend) < 0.05) bend = 0;
      onUpdate(s.id, { bend }, { drag: d.snapshot });
    }
  }

  function onPointerUp() {
    const d = dragRef.current;
    setDragState(null);
    if (!d || !frame) return;
    if (d.mode === "new-arrow" || d.mode === "new-wall" || d.mode === "new-vision") {
      const long = Math.hypot((d.to.x - d.from.x) * frame.width, (d.to.y - d.from.y) * frame.height) >= 0.02 * frame.width;
      if (long && d.mode === "new-vision") onAdd(newVision(d.from, d.to, "new"));
      else if (long && d.mode === "new-wall") onAdd({ kind: "wall", id: crypto.randomUUID(), at: d.from, to: d.to, h: WALL_DEFAULT_H, color: session.color });
      else if (long) onAdd({ kind: "arrow", id: crypto.randomUUID(), arrow: session.arrowKind, from: d.from, to: d.to, color: session.color });
      return;
    }
    onRecord(d.snapshot);
  }

  function onDoubleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!frame) return;
    const hit = hitTest(shapes, toPoint(e), frame, PICK);
    if (hit?.kind === "text" && hit.number !== undefined) setNaming({ at: hit.at, editId: hit.id });
    else if (hit?.kind === "text") setTextState({ at: hit.at, value: hit.text, editId: hit.id });
  }

  const newVision = (from: DrawingPoint, to: DrawingPoint, id: string): DrawingShape => ({
    kind: "vision",
    id: id === "new" ? crypto.randomUUID() : id,
    at: from,
    to,
    spread: session.visionSpread,
    color: session.color,
    ...(session.ringFlat !== RING_FLAT ? { flat: session.ringFlat } : {}),
  });
  const draft: DrawingShape | null =
    drag?.mode === "new-arrow"
      ? { kind: "arrow", id: "draft", arrow: session.arrowKind, from: drag.from, to: drag.to, color: session.color }
      : drag?.mode === "new-wall"
        ? { kind: "wall", id: "draft", at: drag.from, to: drag.to, h: WALL_DEFAULT_H, color: session.color }
        : drag?.mode === "new-vision"
          ? newVision(drag.from, drag.to, "draft")
          : zoneStart
          ? { kind: "zone", id: "draft", at: zoneStart, more: pointer ? [pointer] : [], color: session.color }
          : null;
  // An open zone reaches for the pointer.
  const reaching = (s: DrawingShape): DrawingShape => (openZone && pointer && s.id === openZone.id ? { ...openZone, more: [...openZone.more, pointer] } : s);
  const visible = [...shapes.filter((s) => s.id !== text?.editId).map(reaching), ...(draft ? [draft] : [])];
  const cursor = drag?.mode === "move" ? "grabbing" : hover ? "move" : session.tool === "text" ? "text" : "crosshair";

  return (
    <div
      ref={ref}
      className="absolute inset-0 z-[11]"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {frame && (
        <div
          ref={boxRef}
          className="absolute inset-0 m-auto touch-none select-none"
          style={{ width: frame.width, height: frame.height, cursor }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
          // A press on the frame never takes focus from the label's field (the field's own presses do).
          onMouseDown={(e) => {
            if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
          }}
        >
          <DrawingShapes shapes={visible} frame={frame} animate={false} turning={!reduced} idPrefix={`do${id}`} />
          <DrawingLabels
            shapes={visible}
            frame={frame}
            animate={false}
            selectedId={session.selectedId}
            handle={<span data-handle="size" className="absolute -right-2 -bottom-2 size-3 cursor-nwse-resize rounded-full bg-white ring-[1.5px] ring-black/60" />}
          />
          {selected && selected.id !== text?.editId && !zoneOpen && <Selection shape={selected} frame={frame} />}
          {text && (
            <input
              autoFocus
              value={text.value}
              maxLength={LABEL_MAX_CHARS}
              placeholder="Label"
              aria-label="Label text"
              onChange={(e) => setTextState({ ...text, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  commitText();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setTextState(null);
                }
              }}
              onBlur={commitText}
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute rounded-md bg-black/75 px-2 py-1 text-center font-bold text-white outline-none ring-2 ring-white/70 placeholder:text-white/50"
              style={{
                left: text.at.x * frame.width,
                top: text.at.y * frame.height,
                transform: "translate(-50%, -50%)",
                fontSize: 16,
                width: "14em",
                fontFamily: '"Scoutable Card", system-ui, sans-serif',
              }}
            />
          )}
        </div>
      )}
      {/* Beside the frame, not in it: a press in the list is not a press on the picture. */}
      {frame && naming && (
        <div className="pointer-events-none absolute inset-0 m-auto" style={{ width: frame.width, height: frame.height }}>
          <NamePicker
            open
            anchor={<PopoverAnchor className="absolute size-0" style={{ left: naming.at.x * frame.width, top: naming.at.y * frame.height }} />}
            match={match}
            eventId={eventId}
            leagues={leagues}
            onPick={(player) => {
              onUpdate(naming.editId, plateText(player));
              setNaming(null);
            }}
            onOpenChange={(open) => !open && setNaming(null)}
          />
        </div>
      )}
    </div>
  );
}
