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
  clampShape,
  DEFAULT_DRAWING_COLOR,
  HOLD_MAX,
  HOLD_MIN,
  RING_FLAT,
  type ArrowKind,
  type ClipDrawing,
  type DrawingColor,
  type DrawingShape,
  type SpotlightLook,
} from "@scoutable/shared/lib/clip-drawing";

export type DrawTool = "spotlight" | "arrow" | "zone" | "wall" | "text" | "name";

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
  arrowKind: ArrowKind;
  color: DrawingColor;
  selectedId: string | null;
  past: DrawingShape[][];
  future: DrawingShape[][];
}

const HISTORY = 50;

function recorded(s: DrawSession, shapes: DrawingShape[], selectedId: string | null = s.selectedId): DrawSession {
  return { ...s, drawing: { ...s.drawing, shapes }, past: [...s.past, s.drawing.shapes].slice(-HISTORY), future: [], selectedId };
}

/** The tool, kind and colour a shape was drawn with. */
function drawnWith(s: DrawingShape): Partial<DrawSession> {
  const color = { color: s.color ?? DEFAULT_DRAWING_COLOR };
  switch (s.kind) {
    case "spotlight":
      return { tool: "spotlight", look: s.look ?? "circle", ...(s.look === "ring" ? color : {}) };
    case "arrow":
      return { tool: "arrow", arrowKind: s.arrow, ...color };
    case "text":
      return { tool: s.number === undefined ? "text" : "name", ...color };
    default:
      return { tool: s.kind, ...color };
  }
}

export function useDrawSession() {
  const [session, setSession] = useState<DrawSession | null>(null);
  const ref = useRef<DrawSession | null>(null);
  // Kept between drawings: a coach who wants small names wants them on the next clip too.
  const nameScaleRef = useRef(1);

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
      arrowKind: "cut",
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
    update((s) => recorded(s, [...s.drawing.shapes, clampShape(shape)], shape.id));
  }, [update]);

  /** A change to one shape; `record: false` while dragging (pushHistory records the drag when it ends). */
  const updateShape = useCallback(
    (id: string, patch: Partial<DrawingShape>, opts: { record?: boolean } = {}) => {
      update((s) => {
        const shapes = s.drawing.shapes.map((x) => (x.id === id ? clampShape({ ...x, ...patch } as DrawingShape) : x));
        const flat = "flat" in patch ? shapes.find((x) => x.id === id) : undefined;
        if (flat?.kind === "spotlight" && flat.flat !== undefined) s = { ...s, ringFlat: flat.flat };
        const sized = "scale" in patch ? shapes.find((x) => x.id === id) : undefined;
        if (sized?.kind === "text" && sized.number !== undefined && sized.scale !== undefined) {
          nameScaleRef.current = sized.scale;
          s = { ...s, nameScale: sized.scale };
        }
        return opts.record === false ? { ...s, drawing: { ...s.drawing, shapes } } : recorded(s, shapes);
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
    update((s) => recorded(s, s.drawing.shapes.filter((x) => x.id !== id), s.selectedId === id ? null : s.selectedId));
  }, [update]);

  /** Selecting a shape takes up its tool, kind and colour: the bar shows them, and the next shape is drawn like it. */
  const select = useCallback(
    (id: string | null) =>
      update((s) => {
        const sel = s.drawing.shapes.find((x) => x.id === id);
        return sel ? { ...s, ...drawnWith(sel), selectedId: id } : { ...s, selectedId: null };
      }),
    [update],
  );

  const setTool = useCallback((tool: DrawTool) => update((s) => ({ ...s, tool, selectedId: null })), [update]);

  /** The look for the next spotlight, and for the selected one. */
  const setLook = useCallback(
    (look: SpotlightLook) => {
      update((s) => {
        const sel = s.drawing.shapes.find((x) => x.id === s.selectedId);
        const base: DrawSession = { ...s, look };
        if (sel?.kind !== "spotlight" || (sel.look ?? "circle") === look) return base;
        const circle: DrawingShape = { kind: "spotlight", id: sel.id, at: sel.at, r: sel.r };
        const next: DrawingShape =
          look === "ring" ? { ...circle, look, color: s.color, flat: s.ringFlat } : look === "lamp" ? { ...circle, look } : circle;
        return recorded(base, s.drawing.shapes.map((x) => (x.id === sel.id ? next : x)));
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

  /** The colour for the next shape that has one, and for the selected one. */
  const setColor = useCallback(
    (color: DrawingColor) => {
      update((s) => {
        const sel = s.drawing.shapes.find((x) => x.id === s.selectedId);
        const base = { ...s, color };
        return sel && (sel.kind !== "spotlight" || sel.look === "ring") && sel.color !== color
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
    setArrowKind,
    setColor,
    setHold,
    setStepped,
    undo,
    redo,
    canUndo: !!session && session.past.length > 0,
    canRedo: !!session && session.future.length > 0,
  };
}
