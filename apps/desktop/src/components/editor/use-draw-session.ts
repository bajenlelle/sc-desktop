/**
 * The drawing being made in the editor: its shapes, the tool, the arrow kind
 * and colour for the next shape, the selection, and an undo history of its
 * own (⌘Z while drawing undoes the last shape change, not the playlist's).
 * State only; the page saves the drawing. The ref is the source of truth so
 * `end()` sees a change made in the same event.
 */
import { useCallback, useState } from "react";
import { useRef } from "react";
import {
  carryName,
  clampShape,
  DEFAULT_DRAWING_COLOR,
  HOLD_MAX,
  HOLD_MIN,
  namePlace,
  plateText,
  RING_FLAT,
  VISION_SPREADS,
  tiedSpot,
  type ArrowKind,
  type ClipDrawing,
  type DrawingColor,
  type DrawingShape,
  type SpotlightLook,
} from "@scoutable/shared/lib/clip-drawing";

export type DrawTool = "spotlight" | "arrow" | "zone" | "wall" | "vision" | "text";

type Spotlight = Extract<DrawingShape, { kind: "spotlight" }>;
type Label = Extract<DrawingShape, { kind: "text" }>;

export interface DrawSession {
  /** `matchId:eventId` of the clip drawn on. */
  clipKey: string;
  drawing: ClipDrawing;
  tool: DrawTool;
  look: SpotlightLook;
  /** The next ring's tilt: the last one's, since the camera is the same. */
  ringFlat: number;
  /** The next name plate's size: the last one's. */
  nameScale: number;
  /** The player chosen before there is a spotlight to name: the next one gets them. */
  nextName: { text: string; number: string } | null;
  arrowKind: ArrowKind;
  /** The next field of view's half-width, radians: the last one's. */
  visionSpread: number;
  color: DrawingColor;
  selectedId: string | null;
  past: DrawingShape[][];
  future: DrawingShape[][];
}

const HISTORY = 50;

function recorded(s: DrawSession, shapes: DrawingShape[], selectedId: string | null = s.selectedId): DrawSession {
  return { ...s, drawing: { ...s.drawing, shapes }, past: [...s.past, s.drawing.shapes].slice(-HISTORY), future: [], selectedId };
}

/** The spotlight being worked on, itself or through its name, and that name. */
export function selectedSpot(s: DrawSession): { spot: Spotlight; name: Label | undefined } | null {
  const { shapes } = s.drawing;
  const i = shapes.findIndex((x) => x.id === s.selectedId);
  const sel = shapes[i];
  const spot = sel?.kind === "spotlight" ? sel : tiedSpot(shapes, i);
  if (!spot) return null;
  const next = shapes[shapes.indexOf(spot) + 1];
  return { spot, name: next?.kind === "text" && next.tied ? next : undefined };
}

/** A spotlight's name where it goes by itself. */
function tiedName(spot: Spotlight, plate: { text: string; number: string }, color: DrawingColor, scale: number): DrawingShape {
  const name: Label = { kind: "text", id: crypto.randomUUID(), at: spot.at, ...plate, color, ...(scale !== 1 ? { scale } : {}), tied: true };
  return clampShape({ ...name, at: namePlace(spot, name) });
}

/** The tool, kind and colour the selected shape was drawn with. A spotlight's name is part of it. */
function drawnWith(session: DrawSession): Partial<DrawSession> {
  const at = selectedSpot(session);
  if (at) {
    const { spot, name } = at;
    const color = spot.look === "ring" ? (spot.color ?? DEFAULT_DRAWING_COLOR) : name ? (name.color ?? DEFAULT_DRAWING_COLOR) : session.color;
    return { tool: "spotlight", look: spot.look ?? "circle", color };
  }
  const s = session.drawing.shapes.find((x) => x.id === session.selectedId);
  if (!s) return {};
  const color = { color: s.color ?? DEFAULT_DRAWING_COLOR };
  switch (s.kind) {
    case "arrow":
      return { tool: "arrow", arrowKind: s.arrow, ...color };
    case "vision":
      return { tool: "vision", visionSpread: s.spread, ...color };
    default:
      return { tool: s.kind, ...color };
  }
}

export function useDrawSession() {
  const [session, setSession] = useState<DrawSession | null>(null);
  const ref = useRef<DrawSession | null>(null);
  // Kept between drawings: a coach who wants small names wants them on the next clip too.
  const nameScaleRef = useRef(0.7);

  const update = useCallback((fn: (s: DrawSession) => DrawSession) => {
    const s = ref.current;
    if (!s) return;
    const next = fn(s);
    ref.current = next;
    setSession(next);
  }, []);

  const start = useCallback((clipKey: string, drawing: ClipDrawing) => {
    const s: DrawSession = {
      clipKey,
      drawing,
      tool: "spotlight",
      look: "lamp",
      ringFlat: RING_FLAT,
      nameScale: nameScaleRef.current,
      nextName: null,
      arrowKind: "cut",
      visionSpread: VISION_SPREADS.medium,
      color: DEFAULT_DRAWING_COLOR,
      selectedId: null,
      past: [],
      future: [],
    };
    ref.current = s;
    setSession(s);
  }, []);

  /** Ends the session and hands back the drawing (possibly without shapes); null when none was open. */
  const end = useCallback((): ClipDrawing | null => {
    const s = ref.current;
    ref.current = null;
    setSession(null);
    return s?.drawing ?? null;
  }, []);

  const addShape = useCallback((shape: DrawingShape) => {
    update((s) => {
      const added = clampShape(shape);
      const named = added.kind === "spotlight" && s.nextName ? [tiedName(added, s.nextName, s.color, s.nameScale)] : [];
      return recorded({ ...s, nextName: named.length > 0 ? null : s.nextName }, [...s.drawing.shapes, added, ...named], shape.id);
    });
  }, [update]);

  /**
   * A change to one shape, its name brought along. While dragging, `drag` is the shapes as the drag began: nothing is recorded
   * (pushHistory does when it ends), and a name is placed against them, so it never drifts.
   */
  const updateShape = useCallback(
    (id: string, patch: Partial<DrawingShape>, opts: { drag?: DrawingShape[] } = {}) => {
      update((s) => {
        const changed = s.drawing.shapes.map((x) => (x.id === id ? clampShape({ ...x, ...patch } as DrawingShape) : x));
        // A name dragged by itself goes where it is put.
        const put = "at" in patch && changed.some((x) => x.id === id && x.kind === "text");
        const shapes = put ? changed : carryName(opts.drag ?? s.drawing.shapes, changed, id);
        const flat = "flat" in patch ? shapes.find((x) => x.id === id) : undefined;
        if (flat?.kind === "spotlight" && flat.flat !== undefined) s = { ...s, ringFlat: flat.flat };
        const spread = "spread" in patch ? shapes.find((x) => x.id === id) : undefined;
        if (spread?.kind === "vision") s = { ...s, visionSpread: spread.spread };
        const sized = "scale" in patch ? shapes.find((x) => x.id === id) : undefined;
        if (sized?.kind === "text" && sized.number !== undefined && sized.scale !== undefined) {
          nameScaleRef.current = sized.scale;
          s = { ...s, nameScale: sized.scale };
        }
        return opts.drag ? { ...s, drawing: { ...s.drawing, shapes } } : recorded(s, shapes);
      });
    },
    [update],
  );

  /** Records the shapes as they were before a drag, unless the drag changed nothing. */
  const pushHistory = useCallback(
    (snapshot: DrawingShape[]) => {
      update((s) =>
        JSON.stringify(snapshot) === JSON.stringify(s.drawing.shapes)
          ? s
          : { ...s, past: [...s.past, snapshot].slice(-HISTORY), future: [] },
      );
    },
    [update],
  );

  const removeShape = useCallback((id: string) => {
    // A spotlight takes its name with it.
    update((s) => {
      const shapes = s.drawing.shapes.filter((x, i) => x.id !== id && tiedSpot(s.drawing.shapes, i)?.id !== id);
      return recorded(s, shapes, shapes.some((x) => x.id === s.selectedId) ? s.selectedId : null);
    });
  }, [update]);

  /** Selecting a shape takes up its tool, kind and colour: the bar shows them, and the next shape is drawn like it. */
  const select = useCallback(
    (id: string | null) =>
      update((s) => {
        const next = { ...s, selectedId: s.drawing.shapes.some((x) => x.id === id) ? id : null };
        return { ...next, ...drawnWith(next) };
      }),
    [update],
  );

  const setTool = useCallback((tool: DrawTool) => update((s) => ({ ...s, tool, selectedId: null, nextName: null })), [update]);

  /** The look for the next spotlight, and for the selected one. */
  const setLook = useCallback(
    (look: SpotlightLook) => {
      update((s) => {
        const sel = selectedSpot(s)?.spot;
        const base: DrawSession = { ...s, look };
        if (!sel || (sel.look ?? "circle") === look) return base;
        const circle: DrawingShape = { kind: "spotlight", id: sel.id, at: sel.at, r: sel.r };
        const next: DrawingShape =
          look === "ring" ? { ...circle, look, color: s.color, flat: s.ringFlat } : look === "lamp" ? { ...circle, look } : circle;
        return recorded(base, carryName(s.drawing.shapes, s.drawing.shapes.map((x) => (x.id === sel.id ? next : x)), sel.id));
      });
    },
    [update],
  );

  /** The selected spotlight's player, or the next one's when none is selected; null for no name. */
  const setName = useCallback(
    (player: { name: string; number: string | null } | null) => {
      update((s) => {
        const plate = player ? plateText(player) : null;
        const sel = selectedSpot(s);
        if (!sel) return { ...s, nextName: plate };
        const { spot, name } = sel;
        const { shapes } = s.drawing;
        if (name && plate) return recorded(s, carryName(shapes, shapes.map((x) => (x.id === name.id ? { ...name, ...plate } : x)), name.id));
        if (name) return recorded(s, shapes.filter((x) => x.id !== name.id), spot.id);
        return plate ? recorded(s, shapes.flatMap((x) => (x.id === spot.id ? [x, tiedName(spot, plate, s.color, s.nameScale)] : [x]))) : s;
      });
    },
    [update],
  );

  /** The width for the next field of view, and for the selected one. */
  const setVisionSpread = useCallback(
    (spread: number) => {
      update((s) => {
        const sel = s.drawing.shapes.find((x) => x.id === s.selectedId);
        const base: DrawSession = { ...s, visionSpread: spread };
        return sel?.kind === "vision" && sel.spread !== spread
          ? recorded(base, s.drawing.shapes.map((x) => (x.id === sel.id ? { ...sel, spread } : x)))
          : base;
      });
    },
    [update],
  );

  /** The kind for the next arrow, and for the selected arrow. */
  const setArrowKind = useCallback(
    (kind: ArrowKind) => {
      update((s) => {
        const sel = s.drawing.shapes.find((x) => x.id === s.selectedId);
        const base: DrawSession = { ...s, arrowKind: kind, tool: "arrow", selectedId: sel?.kind === "arrow" ? sel.id : null };
        return sel?.kind === "arrow" && sel.arrow !== kind
          ? recorded(base, s.drawing.shapes.map((x) => (x.id === sel.id ? { ...sel, arrow: kind } : x)))
          : base;
      });
    },
    [update],
  );

  /** The colour for the next shape that has one, and for the selected one; a ring and its name share theirs. */
  const setColor = useCallback(
    (color: DrawingColor) => {
      update((s) => {
        const sel = s.drawing.shapes.find((x) => x.id === s.selectedId);
        const base = { ...s, color };
        const at = selectedSpot(s);
        if (at) {
          const ids = [...(at.spot.look === "ring" ? [at.spot.id] : []), ...(at.name ? [at.name.id] : [])];
          return s.color !== color && ids.length > 0
            ? recorded(base, s.drawing.shapes.map((x) => (ids.includes(x.id) ? ({ ...x, color } as DrawingShape) : x)))
            : base;
        }
        return sel && sel.color !== color
          ? recorded(base, s.drawing.shapes.map((x) => (x.id === sel.id ? { ...sel, color } : x)))
          : base;
      });
    },
    [update],
  );

  const setHold = useCallback(
    (hold: number) => update((s) => ({ ...s, drawing: { ...s.drawing, hold: Math.min(HOLD_MAX, Math.max(HOLD_MIN, hold)) } })),
    [update],
  );

  /** Whether the shapes come one by one while the frame holds. */
  const setStepped = useCallback(
    (on: boolean) =>
      update((s) => {
        const { stepped: _, ...drawing } = s.drawing;
        return { ...s, drawing: on ? { ...drawing, stepped: true } : drawing };
      }),
    [update],
  );

  const undo = useCallback(() => {
    update((s) =>
      s.past.length === 0
        ? s
        : {
            ...s,
            drawing: { ...s.drawing, shapes: s.past[s.past.length - 1] },
            past: s.past.slice(0, -1),
            future: [s.drawing.shapes, ...s.future],
            selectedId: null,
          },
    );
  }, [update]);

  const redo = useCallback(() => {
    update((s) =>
      s.future.length === 0
        ? s
        : {
            ...s,
            drawing: { ...s.drawing, shapes: s.future[0] },
            past: [...s.past, s.drawing.shapes],
            future: s.future.slice(1),
            selectedId: null,
          },
    );
  }, [update]);

  return {
    session,
    start,
    end,
    addShape,
    updateShape,
    pushHistory,
    removeShape,
    select,
    setTool,
    setLook,
    setName,
    setArrowKind,
    setVisionSpread,
    setColor,
    setHold,
    setStepped,
    undo,
    redo,
    canUndo: !!session && session.past.length > 0,
    canRedo: !!session && session.future.length > 0,
  };
}
