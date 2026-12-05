/**
 * A coach's drawing on one frame of a clip, and the geometry every surface
 * draws it with: the editor's and the players' SVG, the phone's
 * react-native-svg and the export's canvas take their points and sizes from
 * here, so all of them draw the same pixels. Points are fractions of the
 * 16:9 frame (x of its width, y of its height); sizes are fractions of the
 * frame's height, so a 720, 1080 or 219 pixel frame looks the same.
 */
import { cropWidthFrac } from "./crop-path";

export type DrawingPoint = { x: number; y: number };
export type ArrowKind = "cut" | "pass" | "screen" | "dribble";
export type DrawingColor = "yellow" | "white" | "red" | "blue";

/** How a spotlight looks: a lamp's beam from above, a ring on the floor, or the bright circle every spotlight was before them. */
export type SpotlightLook = "lamp" | "ring" | "circle";

export type DrawingShape =
  /**
   * Dims the frame around a soft bright hole; `r` is the radius as a fraction of the frame's height (an upright ellipse, rx = 0.8 ry).
   * With `look: "lamp"` the player stands in a beam from above instead: the light lands at the ellipse's foot (at.y + r), so an app
   * that doesn't know the look draws the circle around the same player. Absent is the circle.
   * `look: "ring"` is a ring on the floor at the same foot, in `color`, and dims nothing; `flat` is its height over its width
   * (how steeply the camera looks down), RING_FLAT when absent. Only a ring has the two.
   */
  | { kind: "spotlight"; id: string; at: DrawingPoint; r: number; look?: "lamp" | "ring"; color?: DrawingColor; flat?: number }
  /** `bend` in [-1, 1] moves the curve's control point off the chord's middle along its left normal, as a fraction of the chord; 0 or absent is straight. */
  | { kind: "arrow"; id: string; arrow: ArrowKind; from: DrawingPoint; to: DrawingPoint; bend?: number; color?: DrawingColor }
  /**
   * Players tied together on the floor, `at` and then `more`: two are a line between them, three or more the ground they cover.
   * Zones, fields of view and walls carry `text: ""` (clampShape): released desktops (2.1.0 and before) take any kind they don't
   * know for a label and measure it by its text, and threw on every mouse move in Draw mode without one.
   */
  | { kind: "zone"; id: string; at: DrawingPoint; more: DrawingPoint[]; color?: DrawingColor; text?: "" }
  /**
   * Where a player looks: a fan on the floor from their feet `at` towards `to`, as long as the two are apart and `spread` (radians)
   * to each side, fading as it goes. `flat` is the floor's tilt as a ring's (RING_FLAT when absent).
   */
  | { kind: "vision"; id: string; at: DrawingPoint; to: DrawingPoint; spread: number; flat?: number; color?: DrawingColor; text?: "" }
  /** A wall standing on the floor from `at` to `to`, `h` high (a fraction of the frame's height): where a screen stops a defender. */
  | { kind: "wall"; id: string; at: DrawingPoint; to: DrawingPoint; h: number; color?: DrawingColor; text?: "" }
  /**
   * A one-line label centred on `at`. With `number` it is a player's name plate (plateText, plateParts): "" for a player without a
   * shirt number. Its text is the whole plate in words, so an app that doesn't know plates draws a label that says the same.
   * `scale` is its size against the usual one (labelFont), 1 when absent. `tied`: it is the name of the spotlight right before it in
   * the list (tiedSpot): it goes where that one goes (carryName) and comes with it when the shapes come one by one.
   */
  | { kind: "text"; id: string; at: DrawingPoint; text: string; color?: DrawingColor; number?: string; scale?: number; tied?: true };

/** A drawing freezes one frame of the clip: `t` is that frame in the source video (absolute seconds, like crop keyframes). */
export interface ClipDrawing {
  id: string;
  t: number;
  /** Seconds the picture stands still. */
  hold: number;
  shapes: DrawingShape[];
  /** The shapes come one by one while the picture stands still, in the order they were drawn (drawingStep). */
  stepped?: true;
}

/** Bumped whenever drawings change how they look, so cached renders (send-to-phone links) are redone. */
export const DRAWING_RENDER_VERSION = 2;
export const HOLD_DEFAULT = 4;
export const HOLD_MIN = 1;
export const HOLD_MAX = 10;
export const SPOTLIGHT_DEFAULT_R = 0.085;
export const SPOTLIGHT_MIN_R = 0.04;
export const SPOTLIGHT_MAX_R = 0.3;
/** rx = SPOTLIGHT_ASPECT × ry: players are taller than wide. */
export const SPOTLIGHT_ASPECT = 0.8;
/** The hole's edge fades from this fraction of the radius out to the radius. */
export const SPOTLIGHT_SOFT_FROM = 0.8;
export const SPOTLIGHT_DIM = "rgba(0,0,0,0.55)";
/** The lamp, in shares of its pool of light's half width (itself LAMP_POOL × the spotlight's r). */
const LAMP_POOL = 0.9;
/** The pool is a circle on the floor seen from the stands. */
const LAMP_POOL_FLAT = 0.28;
/** The beam's half width at the top of the frame. */
const LAMP_TOP = 0.55;
/** The beam's edge is soft because it is drawn as this many outlines, each a little narrower: no surface needs a blur. */
const LAMP_LAYERS = 8;
/** The narrowest outline's width. */
const LAMP_CORE = 0.8;
/** The white light in the beam, at the top of the frame and at the floor. */
export const LAMP_LIGHT = { top: 0.2, floor: 0.05 } as const;
/** The white light on the floor, from its middle to its edge (offset, opacity). */
export const LAMP_POOL_STOPS: readonly (readonly [number, number])[] = [[0, 0.3], [0.7, 0.17], [1, 0.05]];
/** A ring's half width, as a share of the spotlight's r. */
const RING_SIZE = 1.05;
export const RING_FLAT = 0.3;
export const RING_FLAT_MIN = 0.12;
export const RING_FLAT_MAX = 0.7;
/** The ring is open behind the player, this far (radians) to each side, and grows to its full width over RING_TAPER: it seems to pass behind the legs. */
const RING_GAP = 0.5;
const RING_TAPER = 0.8;
/** Seconds until a turning ring looks as it did: the export paints this much of it and repeats it. */
export const RING_LOOP = 1.6;
export const LAMP_RIM = "rgba(255,255,255,0.85)";
export const DRAWING_HALO = "rgba(0,0,0,0.45)";
export const LABEL_BACKGROUND = "rgba(0,0,0,0.6)";
export const LABEL_COLOR = "#ffffff";
export const LABEL_MAX_CHARS = 40;
export const LABEL_MIN_SCALE = 0.4;
export const LABEL_MAX_SCALE = 2;
/** No label is drawn smaller than this, in pixels: on a phone the smallest would be dots. */
const LABEL_MIN_FONT = 6;
/** A label's pill in ems of its font, like the note's. */
export const LABEL_EM = { padX: 0.5, padY: 0.3, radius: 0.35, lineHeight: 1.2 } as const;
export const DRAWING_COLORS: Record<DrawingColor, string> = {
  yellow: "#FFD60A",
  white: "#FFFFFF",
  red: "#FF453A",
  blue: "#0A84FF",
};
export const DEFAULT_DRAWING_COLOR: DrawingColor = "yellow";
/** What is written on a colour: a plate's shirt number. */
export const DRAWING_INK: Record<DrawingColor, string> = { yellow: "#000000", white: "#000000", red: "#FFFFFF", blue: "#FFFFFF" };
/** The most players in one zone. */
export const ZONE_MAX_POINTS = 8;
export const WALL_DEFAULT_H = 0.2;
/** A field of view's half-widths, in radians: narrow, the usual, wide; and its limits. */
export const VISION_SPREADS = { narrow: 0.2, medium: 0.35, wide: 0.55 } as const;
export type VisionWidth = keyof typeof VISION_SPREADS;
export const VISION_MIN_SPREAD = 0.08;
export const VISION_MAX_SPREAD = 0.9;
/** The preset a spread is, if it is one. */
export const visionWidth = (spread: number): VisionWidth | undefined =>
  (Object.keys(VISION_SPREADS) as VisionWidth[]).find((k) => Math.abs(VISION_SPREADS[k] - spread) < 0.005);
/**
 * A field of view is one fan of its colour all the way out, with fans laid over it, each shorter, so it is strongest at the
 * player; its sides are lines of the colour. About 0.85 strong at the player and 0.3 at the far end.
 */
const VISION_BASE_OPACITY = 0.3;
const VISION_LAYERS = 20;
const VISION_LAYER_OPACITY = 0.07;
const VISION_SIDE_OPACITY = 0.9;
export const WALL_MIN_H = 0.05;
export const WALL_MAX_H = 0.6;
/** A bent arrow is drawn as this many straight segments. */
export const ARROW_SEGMENTS = 24;

/** Sizes in pixels for one frame. */
export interface DrawingMetrics {
  stroke: number;
  /** Width of the dark line under every stroke. */
  halo: number;
  headLength: number;
  headHalfWidth: number;
  dash: [number, number];
  bar: number;
  zigzagAmp: number;
  zigzagWave: number;
  labelFont: number;
}

export function drawingMetrics(frame: { width: number; height: number }): DrawingMetrics {
  const stroke = Math.max(2, 0.008 * frame.height);
  return {
    stroke,
    halo: 1.8 * stroke,
    headLength: 3.2 * stroke,
    headHalfWidth: 1.6 * stroke,
    dash: [3 * stroke, 2 * stroke],
    bar: 4 * stroke,
    zigzagAmp: 1.2 * stroke,
    zigzagWave: 3 * stroke,
    labelFont: Math.max(11, 0.045 * frame.height),
  };
}

type Frame = { width: number; height: number };
type Arrow = Extract<DrawingShape, { kind: "arrow" }>;
type Spotlight = Extract<DrawingShape, { kind: "spotlight" }>;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const toPx = (p: DrawingPoint, frame: Frame): DrawingPoint => ({ x: p.x * frame.width, y: p.y * frame.height });

function unit(from: DrawingPoint, to: DrawingPoint): DrawingPoint {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  return len > 0 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

/** The left normal of a direction on screen (y down): pointing up for an arrow to the right. */
const leftNormal = (d: DrawingPoint): DrawingPoint => ({ x: d.y, y: -d.x });

/** The arrow's path in pixels: its two ends when straight, a quadratic curve of ARROW_SEGMENTS segments when bent. */
export function arrowPolyline(a: Arrow, frame: Frame): DrawingPoint[] {
  const A = toPx(a.from, frame);
  const B = toPx(a.to, frame);
  const bend = a.bend ?? 0;
  if (!bend) return [A, B];
  const len = Math.hypot(B.x - A.x, B.y - A.y);
  const n = leftNormal(unit(A, B));
  const C = { x: (A.x + B.x) / 2 + n.x * bend * len, y: (A.y + B.y) / 2 + n.y * bend * len };
  const pts: DrawingPoint[] = [];
  for (let i = 0; i <= ARROW_SEGMENTS; i++) {
    const u = i / ARROW_SEGMENTS;
    const v = 1 - u;
    pts.push({ x: v * v * A.x + 2 * v * u * C.x + u * u * B.x, y: v * v * A.y + 2 * v * u * C.y + u * u * B.y });
  }
  return pts;
}

/** The shaft: the path shortened by the head's length so the stroke ends at the head's base. */
export function shaftPolyline(polyline: DrawingPoint[], metrics: DrawingMetrics, hasHead: boolean): DrawingPoint[] {
  if (!hasHead || polyline.length < 2) return [...polyline];
  let remaining = metrics.headLength;
  for (let i = polyline.length - 1; i > 0; i--) {
    const a = polyline[i - 1];
    const b = polyline[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > remaining) {
      const f = remaining / len;
      return [...polyline.slice(0, i), { x: b.x - (b.x - a.x) * f, y: b.y - (b.y - a.y) * f }];
    }
    remaining -= len;
  }
  return [polyline[0], polyline[0]];
}

/** The filled head along the path's last segment; a screen has none. */
export function arrowHead(
  polyline: DrawingPoint[],
  metrics: DrawingMetrics,
  kind: ArrowKind = "cut",
): { base: DrawingPoint; tip: DrawingPoint; left: DrawingPoint; right: DrawingPoint } | null {
  if (kind === "screen" || polyline.length < 2) return null;
  const tip = polyline[polyline.length - 1];
  const d = unit(polyline[polyline.length - 2], tip);
  const n = leftNormal(d);
  const base = { x: tip.x - d.x * metrics.headLength, y: tip.y - d.y * metrics.headLength };
  const w = metrics.headHalfWidth;
  return {
    base,
    tip,
    left: { x: base.x + n.x * w, y: base.y + n.y * w },
    right: { x: base.x - n.x * w, y: base.y - n.y * w },
  };
}

/** A screen's bar: across the path's end, `bar` long, centred on it. */
export function screenBar(polyline: DrawingPoint[], metrics: DrawingMetrics): [DrawingPoint, DrawingPoint] {
  const end = polyline[polyline.length - 1];
  const n = leftNormal(unit(polyline[Math.max(0, polyline.length - 2)], end));
  const h = metrics.bar / 2;
  return [
    { x: end.x + n.x * h, y: end.y + n.y * h },
    { x: end.x - n.x * h, y: end.y - n.y * h },
  ];
}

function pointAlong(polyline: DrawingPoint[], s: number): { point: DrawingPoint; dir: DrawingPoint } {
  let left = s;
  for (let i = 1; i < polyline.length; i++) {
    const a = polyline[i - 1];
    const b = polyline[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= len || i === polyline.length - 1) {
      const f = len > 0 ? Math.min(1, left / len) : 0;
      return { point: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, dir: unit(a, b) };
    }
    left -= len;
  }
  return { point: polyline[0], dir: { x: 1, y: 0 } };
}

function pathLength(polyline: DrawingPoint[]): number {
  let total = 0;
  for (let i = 1; i < polyline.length; i++) total += Math.hypot(polyline[i].x - polyline[i - 1].x, polyline[i].y - polyline[i - 1].y);
  return total;
}

/** A dribble: the shaft as a zigzag (peaks every half wave, alternating sides), its last wave straight so the head sits on a line. */
export function zigzag(shaft: DrawingPoint[], metrics: DrawingMetrics): DrawingPoint[] {
  const total = pathLength(shaft);
  const end = shaft[shaft.length - 1];
  const step = metrics.zigzagWave / 2;
  const straight = Math.max(0, total - metrics.zigzagWave);
  const out: DrawingPoint[] = [shaft[0]];
  let sign = 1;
  for (let s = step; s < straight; s += step) {
    const { point, dir } = pointAlong(shaft, s);
    const n = leftNormal(dir);
    out.push({ x: point.x + n.x * metrics.zigzagAmp * sign, y: point.y + n.y * metrics.zigzagAmp * sign });
    sign = -sign;
  }
  if (straight > 0) out.push(pointAlong(shaft, straight).point);
  out.push(end);
  return out;
}

const fmt = (v: number) => String(Number(v.toFixed(2)));

/** An SVG path through the points; the canvas walks the same list with moveTo/lineTo. */
export function pointsToPath(points: DrawingPoint[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${fmt(p.x)} ${fmt(p.y)}`).join(" ");
}

export function spotlightEllipse(s: Spotlight, frame: Frame): { cx: number; cy: number; rx: number; ry: number } {
  const ry = s.r * frame.height;
  return { cx: s.at.x * frame.width, cy: s.at.y * frame.height, rx: SPOTLIGHT_ASPECT * ry, ry };
}

export interface LampGeometry {
  /** The light on the floor. */
  pool: { cx: number; cy: number; rx: number; ry: number };
  /**
   * The beam's outlines (closed), widest first. Laid over each other at
   * `cover`, they add up to an even edge and a full core: the hole in the
   * dimming, and the shape of the beam's white light.
   */
  layers: { points: DrawingPoint[]; cover: number }[];
  /** The pool's lit edge, thick towards the camera and gone behind the player: two closed outlines, filled even-odd. */
  rim: [DrawingPoint[], DrawingPoint[]];
}

function ellipsePoints(cx: number, cy: number, rx: number, ry: number, from: number, to: number, segments: number): DrawingPoint[] {
  return Array.from({ length: segments + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / segments;
    return { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
  });
}

/** A lamp in pixels: its beam falls from the top of the frame to the foot of the spotlight's ellipse. */
export function lampGeometry(s: Spotlight, frame: Frame): LampGeometry {
  const cx = s.at.x * frame.width;
  const cy = (s.at.y + s.r) * frame.height;
  const rx = LAMP_POOL * s.r * frame.height;
  const ry = LAMP_POOL_FLAT * rx;
  const layers = Array.from({ length: LAMP_LAYERS }, (_, k) => {
    const w = 1 - ((1 - LAMP_CORE) * k) / (LAMP_LAYERS - 1);
    const top = LAMP_TOP * rx * w;
    return {
      // Down the right side, round the pool's near edge and up the left.
      points: [{ x: cx - top, y: 0 }, { x: cx + top, y: 0 }, ...ellipsePoints(cx, cy, rx * w, ry * w, 0, Math.PI, 24)],
      cover: 1 / (LAMP_LAYERS - k),
    };
  });
  const rim: LampGeometry["rim"] = [
    ellipsePoints(cx, cy, rx, ry, 0, 2 * Math.PI, 48),
    ellipsePoints(cx, cy - 0.12 * ry, 0.96 * rx, 0.87 * ry, 0, 2 * Math.PI, 48),
  ];
  return { pool: { cx, cy, rx, ry }, layers, rim };
}

/** A closed outline as an SVG path. */
export const closedPath = (points: DrawingPoint[]): string => `${pointsToPath(points)} Z`;

export interface RingGeometry {
  floor: { cx: number; cy: number; rx: number; ry: number };
  /** Closed outlines with their fills, in the order they are painted. */
  parts: { points: DrawingPoint[]; fill: string }[];
}

/**
 * A ring in pixels, `t` seconds into its turning (it repeats every RING_LOOP
 * seconds): a band in its colour with a dark edge that holds it against a
 * pale floor, three white comets chasing round inside it, and glints that
 * run the other way in the band. Everything thins out at the gap behind the
 * player, so what turns seems to pass behind the legs.
 */
export function ringGeometry(s: Spotlight, frame: Frame, t = 0): RingGeometry {
  const cx = s.at.x * frame.width;
  const cy = (s.at.y + s.r) * frame.height;
  const rx = RING_SIZE * s.r * frame.height;
  const ry = (s.flat ?? RING_FLAT) * rx;
  // Angles run clockwise on screen from the gap's right edge, by the front, to its left edge.
  const start = -Math.PI / 2 + RING_GAP;
  const end = (3 * Math.PI) / 2 - RING_GAP;
  const ease = (u: number) => u * u * (3 - 2 * u);
  const full = (a: number) => ease(clamp(Math.min(a - start, end - a) / RING_TAPER, 0, 1));
  /** A band along the outer radius, in to `inner` (shares of the radius) where `width` is 1. */
  const band = (outer: number, inner: number, from: number, to: number, width: (a: number) => number): DrawingPoint[] => {
    const segments = Math.max(8, Math.ceil((to - from) * 14));
    const angles = Array.from({ length: segments + 1 }, (_, i) => from + ((to - from) * i) / segments);
    const at = (a: number, q: number) => ({ x: cx + rx * q * Math.cos(a), y: cy + ry * q * Math.sin(a) });
    return [...angles.map((a) => at(a, outer)), ...angles.reverse().map((a) => at(a, outer - (outer - inner) * width(a)))];
  };
  /** The part of a turning arc in front of the gap; `shape` is its own width from tail (0) to head (1). */
  const arc = (outer: number, inner: number, tail: number, length: number, shape: (u: number) => number): DrawingPoint[][] =>
    [-2, -1, 0, 1, 2].flatMap((k) => {
      const a0 = tail + k * 2 * Math.PI;
      const from = Math.max(a0, start);
      const to = Math.min(a0 + length, end);
      return to - from > 0.02 ? [band(outer, inner, from, to, (a) => full(a) * shape(clamp((a - a0) / length, 0, 1)))] : [];
    });
  // Three of each, so a third of a turn brings the picture back.
  const third = (2 * Math.PI) / 3;
  const turn = third * (((t / RING_LOOP) % 1) + 1) % third;
  const comet = (u: number) => (u > 0.92 ? Math.sqrt(Math.max(0, (1 - u) / 0.08)) : 1) * u;
  const glint = (u: number) => Math.sin(Math.PI * u);
  const color = DRAWING_COLORS[s.color ?? DEFAULT_DRAWING_COLOR];
  const thirds = [0, 1, 2].map((k) => k * third);
  const parts: RingGeometry["parts"] = [
    { points: band(1.03, 0.77, start, end, full), fill: "rgba(0,0,0,0.4)" },
    { points: band(1, 0.8, start, end, full), fill: color },
    ...thirds.flatMap((a) => arc(1, 0.8, a - turn, 0.9, glint)).map((points) => ({ points, fill: "rgba(255,255,255,0.55)" })),
    ...thirds.flatMap((a) => arc(0.76, 0.57, a + turn - 0.02, 1.66, comet)).map((points) => ({ points, fill: "rgba(0,0,0,0.3)" })),
    ...thirds.flatMap((a) => arc(0.74, 0.59, a + turn, 1.6, comet)).map((points) => ({ points, fill: "rgba(255,255,255,0.95)" })),
  ];
  return { floor: { cx, cy, rx, ry }, parts };
}

/** Whether a drawing keeps moving while its frame is held. */
export const drawingTurns = (shapes: DrawingShape[]): boolean => shapes.some((s) => s.kind === "spotlight" && s.look === "ring");

type Zone = Extract<DrawingShape, { kind: "zone" }>;
type Wall = Extract<DrawingShape, { kind: "wall" }>;

/** Closed outlines filled as one (non-zero, all wound the same way, so they never cancel), in pixels. */
export interface DrawingPart {
  outlines: DrawingPoint[][];
  fill: string;
  /** 1 when absent. */
  opacity?: number;
}

/**
 * Where a drawing is in its motion, in seconds: `turn` drives the rings,
 * `since` is how long it has been on screen. With `step` a new shape starts
 * every `step` seconds, and `still` has it there at once (reduced motion:
 * the order is kept, the movement isn't).
 */
export interface DrawingClock {
  turn: number;
  since: number;
  step?: number;
  still?: boolean;
}
/** A drawing at rest: all of it drawn, its rings standing still. */
export const DRAWING_AT_REST: DrawingClock = { turn: 0, since: Infinity };

const DRAW_SECONDS = 0.5;
const isMovingKind = (s: DrawingShape) => s.kind === "arrow" || s.kind === "vision" || s.kind === "zone" || s.kind === "wall" || (s.kind === "spotlight" && s.look === "ring");
/** Each starts a little after the one before it; however many, all are done within the shortest hold. */
const introStep = (n: number) => (n > 1 ? Math.min(0.12, 0.4 / (n - 1)) : 0);

/** The spotlight a name plate belongs to: the one right before it. Undefined for anything else. */
export function tiedSpot(shapes: DrawingShape[], i: number): Spotlight | undefined {
  const s = shapes[i];
  const before = shapes[i - 1];
  return s?.kind === "text" && s.tied && before?.kind === "spotlight" ? before : undefined;
}

/** Which turn each shape comes in when they come one by one: a spotlight and its name share one. */
export function drawingOrder(shapes: DrawingShape[]): number[] {
  let turn = -1;
  return shapes.map((_, i) => (tiedSpot(shapes, i) ? turn : ++turn));
}

/** How many turns there are. */
export const drawingTurnCount = (shapes: DrawingShape[]): number => (drawingOrder(shapes).at(-1) ?? -1) + 1;

/** Seconds between the shapes of a drawing that comes one by one: the hold shared out evenly. Undefined when it comes all at once. */
export const drawingStep = (d: Pick<ClipDrawing, "hold" | "shapes" | "stepped">): number | undefined =>
  d.stepped && drawingTurnCount(d.shapes) > 1 ? Math.min(HOLD_MAX, Math.max(HOLD_MIN, d.hold)) / drawingTurnCount(d.shapes) : undefined;

/** Seconds one shape of a stepped drawing takes to come: done before the next one starts, and the last before the hold ends. */
export const stepDraw = (step: number): number => Math.min(DRAW_SECONDS, step);

/** How far the shape whose turn is `i` (drawingOrder) has come in a stepped drawing, 0 to 1; everything is there without a `step`. */
export function steppedIn(i: number, clock: DrawingClock): number {
  if (clock.step === undefined) return 1;
  const since = clock.since - i * clock.step;
  if (since < 0) return 0;
  return clock.still ? 1 : easeOut(since / stepDraw(clock.step));
}

/**
 * Seconds until everything that is drawn out (arrows, zones, walls, rings)
 * stands, 0 when nothing is; with a `step`, until the last shape has come.
 */
export function drawingIntro(shapes: DrawingShape[], step?: number): number {
  if (step !== undefined) return shapes.length === 0 ? 0 : (drawingTurnCount(shapes) - 1) * step + stepDraw(step);
  const n = shapes.filter(isMovingKind).length;
  return n === 0 ? 0 : DRAW_SECONDS + introStep(n) * (n - 1);
}

const easeOut = (u: number) => 1 - (1 - clamp(u, 0, 1)) ** 3;

/** The outline wound one way, whichever way it was made. */
function wound(points: DrawingPoint[]): DrawingPoint[] {
  let area = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    area += p.x * q.y - q.x * p.y;
  });
  return area < 0 ? [...points].reverse() : points;
}

/** The path's first `length` pixels. */
function pathUntil(path: DrawingPoint[], length: number): DrawingPoint[] {
  let left = length;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len >= left) {
      const u = len > 0 ? left / len : 0;
      return [...path.slice(0, i), { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }];
    }
    left -= len;
  }
  return path;
}

/** The path between two lengths along it. */
function pathBetween(path: DrawingPoint[], from: number, to: number): DrawingPoint[] {
  const head = pathUntil(path, to);
  return pathUntil([...head].reverse(), Math.max(0, pathLength(head) - from)).reverse();
}

/** A line with a width of its own at every length along it, as an outline. */
function ribbon(path: DrawingPoint[], width: (s: number) => number, start = 0): DrawingPoint[] {
  const left: DrawingPoint[] = [];
  const right: DrawingPoint[] = [];
  let s = start;
  path.forEach((p, i) => {
    if (i > 0) s += Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y);
    const n0 = leftNormal(unit(path[Math.max(0, i - 1)], path[Math.max(1, i)]));
    const n1 = leftNormal(unit(path[Math.min(path.length - 2, i)], path[Math.min(path.length - 1, i + 1)]));
    const len = Math.hypot(n0.x + n1.x, n0.y + n1.y) || 1;
    const n = { x: (n0.x + n1.x) / len, y: (n0.y + n1.y) / len };
    // A corner's outline reaches further out than the line's half width, within reason.
    const w = (width(s) / 2) * Math.min(1.5, 2 / len);
    left.push({ x: p.x + n.x * w, y: p.y + n.y * w });
    right.push({ x: p.x - n.x * w, y: p.y - n.y * w });
  });
  return wound([...left, ...right.reverse()]);
}

/** An outline pushed `by` pixels out from its middle. */
function grown(points: DrawingPoint[], by: number): DrawingPoint[] {
  const c = { x: points.reduce((a, p) => a + p.x, 0) / points.length, y: points.reduce((a, p) => a + p.y, 0) / points.length };
  return points.map((p) => {
    const d = unit(c, p);
    return { x: p.x + d.x * by, y: p.y + d.y * by };
  });
}

/**
 * An arrow `drawn` (0 to 1) of the way: thin where it starts and full at a
 * notched head, its soft shadow on the floor under it (a few outlines, each
 * smaller, like the lamp's edge) and a dark edge against pale floors.
 */
export function arrowParts(a: Arrow, frame: Frame, drawn = 1): DrawingPart[] {
  const base = drawingMetrics(frame);
  const u = base.stroke;
  const m: DrawingMetrics = { ...base, headLength: 4.4 * u, headHalfWidth: 2.2 * u };
  const whole = arrowPolyline(a, frame);
  const total = pathLength(whole);
  if (total <= 0 || drawn <= 0) return [];
  const hasHead = a.arrow !== "screen";
  const line = pathUntil(whole, Math.min(total, Math.max(total * drawn, hasHead ? m.headLength + 1 : 1)));
  const head = arrowHead(line, m, a.arrow);
  // The shaft runs into the head's notch.
  const shaft = shaftPolyline(line, { ...m, headLength: 0.72 * m.headLength }, hasHead);
  const path = a.arrow === "dribble" ? zigzag(shaft, m) : shaft;
  const length = pathLength(path);
  const width = (s: number) => u * (0.45 + 0.8 * clamp(s / Math.max(1, total), 0, 1));
  const pieces: { path: DrawingPoint[]; start: number }[] = [];
  if (a.arrow === "pass") {
    for (let s = 0; s < length; s += m.dash[0] + m.dash[1]) pieces.push({ path: pathBetween(path, s, Math.min(length, s + m.dash[0])), start: s });
  } else pieces.push({ path, start: 0 });
  const barAt = clamp((drawn - 0.7) / 0.3, 0, 1);
  const outlines = (by: number): DrawingPoint[][] => {
    const out = pieces.filter((p) => p.path.length > 1 && pathLength(p.path) > 0.5).map((p) => ribbon(p.path, (s) => width(s) + 2 * by, p.start));
    if (head) {
      const d = unit(head.base, head.tip);
      const notch = { x: head.base.x + d.x * 0.25 * m.headLength, y: head.base.y + d.y * 0.25 * m.headLength };
      out.push(wound(grown([head.tip, head.left, notch, head.right], by * 1.4)));
    } else if (barAt > 0) {
      out.push(ribbon(screenBar(line, { ...m, bar: 6 * u * barAt }), () => 1.5 * u + 2 * by));
    }
    return out;
  };
  const drop = 0.9 * u;
  const shadow = [0.9, 0.5, 0.1].map((by) => ({
    outlines: outlines(by * u).map((o) => o.map((p) => ({ x: p.x, y: p.y + drop }))),
    fill: "rgba(0,0,0,0.14)",
  }));
  return [...shadow, { outlines: outlines(0.22 * u), fill: DRAWING_HALO }, { outlines: outlines(0), fill: DRAWING_COLORS[a.color ?? DEFAULT_DRAWING_COLOR] }];
}

export const zonePoints = (s: Zone): DrawingPoint[] => [s.at, ...s.more];

/** A zone `drawn` of the way: a small ring at each player, the lines between them, and the ground inside, whatever order they were clicked in. */
export function zoneParts(s: Zone, frame: Frame, drawn = 1): DrawingPart[] {
  const u = drawingMetrics(frame).stroke;
  const rx = 0.036 * frame.height;
  const ry = RING_FLAT * rx;
  const clicked = zonePoints(s).map((p) => toPx(p, frame));
  const mid = { x: clicked.reduce((a, p) => a + p.x, 0) / clicked.length, y: clicked.reduce((a, p) => a + p.y, 0) / clicked.length };
  // Round the middle, so the edges never cross.
  const pts = clicked.length < 3 ? clicked : [...clicked].sort((a, b) => Math.atan2(a.y - mid.y, a.x - mid.x) - Math.atan2(b.y - mid.y, b.x - mid.x));
  const color = DRAWING_COLORS[s.color ?? DEFAULT_DRAWING_COLOR];
  const edges = pts.length < 2 ? [] : pts.length === 2 ? [[pts[0], pts[1]]] : pts.map((p, i) => [p, pts[(i + 1) % pts.length]]);
  const lines = (by: number) =>
    edges.flatMap(([a, b]) => {
      const d = unit(a, b);
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      // From ring to ring, not through them.
      const gap = 1 / Math.hypot(d.x / rx, d.y / ry);
      const reach = (len - 2 * gap) * drawn;
      if (reach <= 1) return [];
      const at = (q: number) => ({ x: a.x + d.x * q, y: a.y + d.y * q });
      return [ribbon([at(gap), at(gap + reach)], () => 0.8 * u + 2 * by)];
    });
  // Open behind the player, like the big ring.
  const rings = (by: number) =>
    pts.map((p) => ribbon(ellipsePoints(p.x, p.y, rx, ry, -Math.PI / 2 + RING_GAP, (3 * Math.PI) / 2 - RING_GAP, 32), () => 0.8 * u + 2 * by));
  const parts: DrawingPart[] = [];
  if (pts.length > 2) parts.push({ outlines: [wound(pts)], fill: color, opacity: 0.3 * drawn });
  parts.push({ outlines: [...lines(0.25 * u), ...rings(0.25 * u)], fill: DRAWING_HALO, opacity: Math.min(1, 2 * drawn) });
  parts.push({ outlines: [...lines(0), ...rings(0)], fill: color, opacity: Math.min(1, 2 * drawn) });
  return parts;
}

type Vision = Extract<DrawingShape, { kind: "vision" }>;

/** A field of view in pixels: its apex, where it reaches on the floor, which way it looks there, and the floor's tilt. */
function visionFloor(s: Vision, frame: Frame) {
  const apex = toPx(s.at, frame);
  const to = toPx(s.to, frame);
  const flat = s.flat ?? RING_FLAT;
  // On the floor seen from above, heights are divided by the tilt.
  const dx = to.x - apex.x;
  const dy = (to.y - apex.y) / flat;
  return { apex, flat, reach: Math.hypot(dx, dy), heading: Math.atan2(dy, dx) };
}

/** A point of the floor `r` pixels from the player, at `angle` (on the floor seen from above). */
function onFloor(f: ReturnType<typeof visionFloor>, r: number, angle: number): DrawingPoint {
  return { x: f.apex.x + r * Math.cos(angle), y: f.apex.y + r * Math.sin(angle) * f.flat };
}

/** Where a field of view's width handle is: the end of its left edge. */
export function visionEdge(s: Vision, frame: Frame): DrawingPoint {
  const f = visionFloor(s, frame);
  return onFloor(f, f.reach, f.heading - s.spread);
}

/** The spread of a field of view whose edge is pulled to `p` (pixels). */
export function visionSpreadAt(s: Vision, p: DrawingPoint, frame: Frame): number {
  const f = visionFloor(s, frame);
  const angle = Math.atan2((p.y - f.apex.y) / f.flat, p.x - f.apex.x);
  const off = Math.abs(Math.atan2(Math.sin(angle - f.heading), Math.cos(angle - f.heading)));
  return clamp(off, VISION_MIN_SPREAD, VISION_MAX_SPREAD);
}

/** A field of view `drawn` of the way out: fans laid one over another, its sides, a spot at the player's feet. */
export function visionParts(s: Vision, frame: Frame, drawn = 1): DrawingPart[] {
  const f = visionFloor(s, frame);
  const color = DRAWING_COLORS[s.color ?? DEFAULT_DRAWING_COLOR];
  const fan = (r: number): DrawingPoint[] => {
    // Even, so the middle of its edge is where the player looks.
    const segments = 2 * Math.max(4, Math.ceil(s.spread * 15));
    const arc = Array.from({ length: segments + 1 }, (_, i) => onFloor(f, r, f.heading - s.spread + (2 * s.spread * i) / segments));
    return wound([f.apex, ...arc]);
  };
  const reach = f.reach * drawn;
  const spot = 0.012 * frame.height;
  const u = drawingMetrics(frame).stroke;
  // Each side thins out towards the far end, like the light.
  const side = (angle: number) => ribbon([f.apex, onFloor(f, reach, angle)], (len) => u * (1 - (0.7 * len) / Math.max(1, reach)));
  const opacity = Math.min(1, 2 * drawn);
  return [
    { outlines: [fan(reach)], fill: color, opacity: VISION_BASE_OPACITY },
    { outlines: [side(f.heading - s.spread), side(f.heading + s.spread)], fill: color, opacity: VISION_SIDE_OPACITY * opacity },
    ...Array.from({ length: VISION_LAYERS }, (_, k): DrawingPart => ({ outlines: [fan((reach * (k + 1)) / VISION_LAYERS)], fill: color, opacity: VISION_LAYER_OPACITY })),
    { outlines: [wound(ellipsePoints(f.apex.x, f.apex.y, spot, spot * f.flat * 1.6, 0, 2 * Math.PI, 24))], fill: color, opacity },
  ];
}

/** Whether a pixel is on a field of view, within `tolerance` pixels. */
function onVision(s: Vision, P: DrawingPoint, frame: Frame, tolerance: number): boolean {
  const f = visionFloor(s, frame);
  const dx = P.x - f.apex.x;
  const dy = (P.y - f.apex.y) / f.flat;
  const r = Math.hypot(dx, dy);
  if (r <= tolerance + 0.012 * frame.height) return true;
  if (r > f.reach + tolerance) return false;
  const off = Math.abs(Math.atan2(Math.sin(Math.atan2(dy, dx) - f.heading), Math.cos(Math.atan2(dy, dx) - f.heading)));
  return off <= s.spread + tolerance / Math.max(1, r);
}

/** A wall `drawn` of the way up: a pane in its colour between two pale beams. */
export function wallParts(s: Wall, frame: Frame, drawn = 1): DrawingPart[] {
  const a = toPx(s.at, frame);
  const b = toPx(s.to, frame);
  const h = s.h * frame.height * drawn;
  const thick = 0.02 * frame.height;
  const deep = { x: 0.012 * frame.height, y: -0.008 * frame.height };
  const color = DRAWING_COLORS[s.color ?? DEFAULT_DRAWING_COLOR];
  const quad = (y0: number, y1: number): DrawingPoint[] => [{ x: a.x, y: a.y + y0 }, { x: b.x, y: b.y + y0 }, { x: b.x, y: b.y + y1 }, { x: a.x, y: a.y + y1 }];
  const beam = (y: number): DrawingPart[] => {
    const top = quad(y, y);
    const face = [top[0], top[1], { x: b.x + deep.x, y: b.y + y + deep.y }, { x: a.x + deep.x, y: a.y + y + deep.y }];
    const right = a.x > b.x ? a : b;
    const end = [{ x: right.x, y: right.y + y }, { x: right.x + deep.x, y: right.y + y + deep.y }, { x: right.x + deep.x, y: right.y + y + deep.y + thick }, { x: right.x, y: right.y + y + thick }];
    return [
      { outlines: [wound(face)], fill: "#FFFFFF" },
      { outlines: [wound(end)], fill: "#A9ABB3" },
      { outlines: [wound(quad(y, y + thick))], fill: "#D5D6DB" },
    ];
  };
  const floor = quad(0, thick).map((p) => ({ x: p.x, y: p.y + 0.5 * thick }));
  const opacity = Math.min(1, 2 * drawn);
  return [
    { outlines: [wound(grown(floor, 0.3 * thick))], fill: "rgba(0,0,0,0.25)" },
    ...beam(0),
    { outlines: [wound(quad(-h, 0))], fill: color, opacity: 0.38 },
    ...beam(-h - thick),
  ].map((part: DrawingPart) => ({ ...part, opacity: (part.opacity ?? 1) * opacity }));
}

/**
 * Everything of a drawing that is filled outlines, in the order it is
 * painted: the zones, fields of view and rings on the floor, the walls, the arrows. Every
 * surface and the export fill this same list; the lamps and circles
 * (dimming) go under it and the labels over it.
 */
export function drawingParts(shapes: DrawingShape[], frame: Frame, clock: DrawingClock = DRAWING_AT_REST): DrawingPart[] {
  const moving = shapes.filter(isMovingKind);
  const gap = introStep(moving.length);
  const order = drawingOrder(shapes);
  const drawn = moving.map((s, i) => ({
    s,
    d: clock.step === undefined ? easeOut((clock.since - i * gap) / DRAW_SECONDS) : steppedIn(order[shapes.indexOf(s)], clock),
  }));
  const zones = drawn.flatMap(({ s, d }) => (s.kind === "zone" && d > 0 ? zoneParts(s, frame, d) : []));
  const visions = drawn.flatMap(({ s, d }) => (s.kind === "vision" && d > 0 ? visionParts(s, frame, d) : []));
  const rings = drawn.flatMap(({ s, d }) => {
    if (s.kind !== "spotlight" || d <= 0) return [];
    const { floor, parts } = ringGeometry(s, frame, clock.turn);
    // It opens out from under the player.
    const k = 0.6 + 0.4 * d;
    const out = (p: DrawingPoint) => (k === 1 ? p : { x: floor.cx + (p.x - floor.cx) * k, y: floor.cy + (p.y - floor.cy) * k });
    return parts.map((part): DrawingPart => ({ outlines: [part.points.map(out)], fill: part.fill, opacity: d }));
  });
  const walls = drawn.flatMap(({ s, d }) => (s.kind === "wall" && d > 0 ? wallParts(s, frame, d) : []));
  const arrows = drawn.flatMap(({ s, d }) => (s.kind === "arrow" ? arrowParts(s, frame, d) : []));
  return [...zones, ...visions, ...rings, ...walls, ...arrows];
}

export const partPath = (part: DrawingPart): string => part.outlines.map(closedPath).join(" ");

/** The shape with each of its points moved. */
export function mapPoints(s: DrawingShape, fn: (p: DrawingPoint) => DrawingPoint): DrawingShape {
  switch (s.kind) {
    case "arrow":
      return { ...s, from: fn(s.from), to: fn(s.to) };
    case "zone":
      return { ...s, at: fn(s.at), more: s.more.map(fn) };
    case "wall":
    case "vision":
      return { ...s, at: fn(s.at), to: fn(s.to) };
    default:
      return { ...s, at: fn(s.at) };
  }
}

/** Where a lamp's light lands or a ring lies. */
export const floorEllipse = (s: Spotlight, frame: Frame): LampGeometry["pool"] =>
  s.look === "ring" ? ringGeometry(s, frame).floor : lampGeometry(s, frame).pool;

/** The lamp or ring at a point: `feet` is where the player stands. */
export function standingAt(feet: DrawingPoint, r: number): { at: DrawingPoint; r: number } {
  const size = clamp(r, SPOTLIGHT_MIN_R, SPOTLIGHT_MAX_R);
  return { at: { x: feet.x, y: feet.y - size }, r: size };
}

/** The `r` of a lamp or ring that reaches `px` pixels from its middle. */
export const standingRadius = (look: "lamp" | "ring", px: number, frame: Frame): number =>
  px / ((look === "ring" ? RING_SIZE : LAMP_POOL) * frame.height);

const clampPoint = (p: DrawingPoint): DrawingPoint => ({ x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) });

/** A label's text as it is kept: trimmed, at most LABEL_MAX_CHARS characters (never half an emoji). */
export function labelText(text: string): string {
  return Array.from(text.trim()).slice(0, LABEL_MAX_CHARS).join("").trim();
}

/** A label's font in pixels, at its own size. */
export const labelFont = (s: Extract<DrawingShape, { kind: "text" }>, m: DrawingMetrics): number =>
  Math.max(LABEL_MIN_FONT, m.labelFont * (s.scale ?? 1));

const PLATE_NUMBER = /^\d{1,3}$/;
const plateNumber = (number: string | null): string => (number !== null && PLATE_NUMBER.test(number) ? number : "");

/** A player's name plate: the fields that make a label one. */
export function plateText(player: { name: string; number: string | null }): { text: string; number: string } {
  const number = plateNumber(player.number);
  return { text: labelText(number ? `#${number} ${player.name}` : player.name), number };
}

/** A plate's number and name, drawn side by side; null for a label (and for a plate without a number, which looks like one). */
export function plateParts(s: Extract<DrawingShape, { kind: "text" }>): { number: string; name: string } | null {
  const prefix = `#${s.number} `;
  return s.number && s.text.startsWith(prefix) ? { number: s.number, name: s.text.slice(prefix.length) } : null;
}

/** The shape kept inside the frame and its limits. */
export function clampShape(s: DrawingShape): DrawingShape {
  switch (s.kind) {
    case "spotlight":
      return { ...s, at: clampPoint(s.at), r: clamp(s.r, SPOTLIGHT_MIN_R, SPOTLIGHT_MAX_R), ...(s.flat !== undefined ? { flat: clamp(s.flat, RING_FLAT_MIN, RING_FLAT_MAX) } : {}) };
    case "arrow":
      return { ...s, from: clampPoint(s.from), to: clampPoint(s.to), ...(s.bend !== undefined ? { bend: clamp(s.bend, -1, 1) } : {}) };
    // `text: ""` for released apps (the zone's type above).
    case "zone":
      return { ...s, at: clampPoint(s.at), more: s.more.slice(0, ZONE_MAX_POINTS - 1).map(clampPoint), text: "" };
    case "wall":
      return { ...s, at: clampPoint(s.at), to: clampPoint(s.to), h: clamp(s.h, WALL_MIN_H, WALL_MAX_H), text: "" };
    case "vision":
      return { ...s, at: clampPoint(s.at), to: clampPoint(s.to), spread: clamp(s.spread, VISION_MIN_SPREAD, VISION_MAX_SPREAD), ...(s.flat !== undefined ? { flat: clamp(s.flat, RING_FLAT_MIN, RING_FLAT_MAX) } : {}), text: "" };
    case "text":
      return { ...s, at: clampPoint(s.at), text: labelText(s.text), ...(s.scale !== undefined ? { scale: clamp(s.scale, LABEL_MIN_SCALE, LABEL_MAX_SCALE) } : {}) };
  }
}

const k3 = (v: number) => v.toFixed(3);

/**
 * A shape's fields in a fixed order, at three decimals: jsonb hands objects
 * back with its own key order, so a key built from JSON.stringify would
 * change after a reload. The id is left out: it names the shape, it isn't
 * what is drawn.
 */
export function drawingShapeKey(s: DrawingShape): string {
  switch (s.kind) {
    case "spotlight":
      return `s:${k3(s.at.x)}:${k3(s.at.y)}:${k3(s.r)}${s.look === "ring" ? `:ring:${s.color ?? ""}:${k3(s.flat ?? RING_FLAT)}` : s.look === "lamp" ? ":lamp" : ""}`;
    case "arrow":
      return `a:${s.arrow}:${k3(s.from.x)}:${k3(s.from.y)}:${k3(s.to.x)}:${k3(s.to.y)}:${k3(s.bend ?? 0)}:${s.color ?? ""}`;
    case "zone":
      return `z:${zonePoints(s).map((p) => `${k3(p.x)}:${k3(p.y)}`).join(":")}:${s.color ?? ""}`;
    case "wall":
      return `w:${k3(s.at.x)}:${k3(s.at.y)}:${k3(s.to.x)}:${k3(s.to.y)}:${k3(s.h)}:${s.color ?? ""}`;
    case "vision":
      return `v:${k3(s.at.x)}:${k3(s.at.y)}:${k3(s.to.x)}:${k3(s.to.y)}:${k3(s.spread)}:${k3(s.flat ?? RING_FLAT)}:${s.color ?? ""}`;
    case "text":
      return `${s.number === undefined ? "t" : s.tied ? "nt" : "n"}:${k3(s.at.x)}:${k3(s.at.y)}:${s.color ?? ""}:${s.scale === undefined ? "" : `${k3(s.scale)}:`}${s.text}`;
  }
}

const ARROW_KINDS: readonly ArrowKind[] = ["cut", "pass", "screen", "dribble"];
type Raw = Record<string, unknown>;
const isRaw = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const rawPoint = (v: unknown): DrawingPoint | null => (isRaw(v) && finite(v.x) && finite(v.y) ? { x: v.x, y: v.y } : null);
const rawColor = (v: unknown): { color?: DrawingColor } =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(DRAWING_COLORS, v) ? { color: v as DrawingColor } : {};

/**
 * A shape read from data someone else wrote (a published scouting report),
 * with the id it is given: its kind and fields checked, then held inside the
 * frame and its limits like the editor's (clampShape). Null when it can't be
 * drawn; a colour it doesn't know is left out (the default draws instead).
 */
export function parseDrawingShape(raw: unknown, id: string): DrawingShape | null {
  if (!isRaw(raw)) return null;
  switch (raw.kind) {
    case "spotlight": {
      const at = rawPoint(raw.at);
      if (!at || !finite(raw.r)) return null;
      const base = { kind: "spotlight" as const, id, at, r: raw.r };
      if (raw.look === "ring") return clampShape({ ...base, look: "ring", ...rawColor(raw.color), ...(finite(raw.flat) ? { flat: raw.flat } : {}) });
      return clampShape(raw.look === "lamp" ? { ...base, look: "lamp" } : base);
    }
    case "arrow": {
      const from = rawPoint(raw.from);
      const to = rawPoint(raw.to);
      const arrow = ARROW_KINDS.find((k) => k === raw.arrow);
      if (!from || !to || !arrow || (raw.bend !== undefined && !finite(raw.bend))) return null;
      return clampShape({ kind: "arrow", id, arrow, from, to, ...(finite(raw.bend) ? { bend: raw.bend } : {}), ...rawColor(raw.color) });
    }
    case "zone": {
      const at = rawPoint(raw.at);
      const more = Array.isArray(raw.more) ? raw.more.slice(0, ZONE_MAX_POINTS - 1).map(rawPoint) : [];
      if (!at || more.length === 0 || !more.every((p) => p !== null)) return null;
      return clampShape({ kind: "zone", id, at, more, ...rawColor(raw.color) });
    }
    case "wall": {
      const at = rawPoint(raw.at);
      const to = rawPoint(raw.to);
      return at && to && finite(raw.h) ? clampShape({ kind: "wall", id, at, to, h: raw.h, ...rawColor(raw.color) }) : null;
    }
    case "vision": {
      const at = rawPoint(raw.at);
      const to = rawPoint(raw.to);
      if (!at || !to || !finite(raw.spread)) return null;
      return clampShape({ kind: "vision", id, at, to, spread: raw.spread, ...(finite(raw.flat) ? { flat: raw.flat } : {}), ...rawColor(raw.color) });
    }
    case "text": {
      const at = rawPoint(raw.at);
      const text = typeof raw.text === "string" ? labelText(raw.text) : "";
      return at && text ? clampShape({ kind: "text", id, at, text, ...rawColor(raw.color), ...(typeof raw.number === "string" ? { number: plateNumber(raw.number) } : {}), ...(finite(raw.scale) ? { scale: raw.scale } : {}), ...(raw.tied === true ? { tied: true } : {}) }) : null;
    }
    default:
      return null;
  }
}

/**
 * A point of the 16:9 frame in the 9:16 export's crop window centred at `cx`
 * (a fraction of the source width, as crop keyframes). The window's left
 * edge is clamped inside the frame like the export's crop; assumes a 16:9
 * source, like the editor's crop window.
 */
export function toCropFrame(p: DrawingPoint, cx: number): DrawingPoint {
  const cw = cropWidthFrac(16, 9);
  const left = clamp(cx - cw / 2, 0, 1 - cw);
  return { x: (p.x - left) / cw, y: p.y };
}

/** A label's pill in pixels, centred on its point; the width is estimated from the character count (good enough to pick it). */
export function labelBox(s: Extract<DrawingShape, { kind: "text" }>, frame: Frame): { x: number; y: number; width: number; height: number } {
  const font = labelFont(s, drawingMetrics(frame));
  const width = font * (0.6 * Array.from(s.text).length + 2 * LABEL_EM.padX);
  const height = font * (LABEL_EM.lineHeight + 2 * LABEL_EM.padY);
  const c = toPx(s.at, frame);
  return { x: c.x - width / 2, y: c.y - height / 2, width, height };
}

/** The frame a name's place is worked out in; its points are fractions, so it holds in every other. */
const PLACE: Frame = { width: 1280, height: 720 };
const NAME_GAP = 0.012;

/** The middle of a spotlight's lower edge: the near edge of a lamp's pool or a ring, the foot of a circle. */
function spotFoot(s: Spotlight): DrawingPoint {
  const e = s.look ? floorEllipse(s, PLACE) : spotlightEllipse(s, PLACE);
  return { x: s.at.x, y: (e.cy + e.ry) / PLACE.height };
}

/** Where a spotlight's name goes by itself: centred just under it, or over it where the frame ends too soon; whole inside the frame. */
export function namePlace(spot: Spotlight, name: Extract<DrawingShape, { kind: "text" }>): DrawingPoint {
  const box = labelBox(name, PLACE);
  const w = Math.min(0.5, box.width / PLACE.width / 2);
  const h = box.height / PLACE.height / 2;
  const foot = spotFoot(spot);
  const e = spot.look ? floorEllipse(spot, PLACE) : spotlightEllipse(spot, PLACE);
  const under = foot.y + NAME_GAP + h;
  const y = under + h <= 1 ? under : (e.cy - e.ry) / PLACE.height - NAME_GAP - h;
  return { x: clamp(foot.x, w, 1 - w), y: clamp(y, h, 1 - h) };
}

/**
 * The shapes after `id` changed, with a spotlight's name brought along. A name
 * still at its own place stays at it, whatever is moved or resized; one the
 * coach has dragged keeps its distance to the spotlight. `before` is how the
 * shapes were when the change (a whole drag) began.
 */
export function carryName(before: DrawingShape[], after: DrawingShape[], id: string): DrawingShape[] {
  return after.map((name, i) => {
    const spot = tiedSpot(after, i);
    if (!spot || name.kind !== "text" || (spot.id !== id && name.id !== id)) return name;
    const oldSpot = before.find((s): s is Spotlight => s.id === spot.id && s.kind === "spotlight");
    const oldName = before.find((s): s is Extract<DrawingShape, { kind: "text" }> => s.id === name.id && s.kind === "text");
    if (!oldSpot || !oldName) return name;
    const own = namePlace(oldSpot, oldName);
    if (Math.hypot(own.x - oldName.at.x, own.y - oldName.at.y) < 0.002) return { ...name, at: namePlace(spot, name) };
    if (name.id === id) return name;
    const [from, to] = [spotFoot(oldSpot), spotFoot(spot)];
    return { ...name, at: clampPoint({ x: oldName.at.x + to.x - from.x, y: oldName.at.y + to.y - from.y }) };
  });
}

function distanceToPolyline(p: DrawingPoint, polyline: DrawingPoint[]): number {
  let best = Infinity;
  for (let i = 1; i < polyline.length; i++) {
    const a = polyline[i - 1];
    const b = polyline[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const u = len2 > 0 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy)));
  }
  return best;
}

/**
 * The shape under a point (a fraction of the frame), the last drawn first,
 * or null. `spotlights: false` leaves spotlights out, so an arrow or a label
 * can start on the spotlighted player; `zones`, `walls` and `visions` likewise.
 */
export function hitTest(
  shapes: DrawingShape[],
  p: DrawingPoint,
  frame: Frame,
  tolerancePx: number,
  opts: { spotlights?: boolean; zones?: boolean; walls?: boolean; visions?: boolean } = {},
): DrawingShape | null {
  const P = toPx(p, frame);
  const m = drawingMetrics(frame);
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (s.kind === "spotlight") {
      if (opts.spotlights === false) continue;
      // A circle is its player, a ring its place on the floor, a lamp both.
      const on = [...(s.look === "ring" ? [] : [spotlightEllipse(s, frame)]), ...(s.look ? [floorEllipse(s, frame)] : [])];
      if (on.some((e) => ((P.x - e.cx) / (e.rx + tolerancePx)) ** 2 + ((P.y - e.cy) / (e.ry + tolerancePx)) ** 2 <= 1)) return s;
    } else if (s.kind === "arrow") {
      if (distanceToPolyline(P, arrowPolyline(s, frame)) <= 2 * m.stroke + 6 + tolerancePx) return s;
    } else if (s.kind === "zone") {
      // Its lines and its players, not the ground inside: more is drawn there.
      if (opts.zones === false) continue;
      const pts = zonePoints(s).map((q) => toPx(q, frame));
      const reach = m.stroke + 4 + tolerancePx;
      const lines = zoneParts(s, frame).at(-1)!.outlines;
      if (pts.some((q) => Math.hypot(P.x - q.x, P.y - q.y) <= 0.03 * frame.height + tolerancePx)) return s;
      if (lines.some((o) => distanceToPolyline(P, o) <= reach)) return s;
    } else if (s.kind === "vision") {
      if (opts.visions !== false && onVision(s, P, frame, tolerancePx)) return s;
    } else if (s.kind === "wall") {
      if (opts.walls === false) continue;
      const a = toPx(s.at, frame);
      const b = toPx(s.to, frame);
      const x0 = Math.min(a.x, b.x) - tolerancePx;
      const x1 = Math.max(a.x, b.x) + tolerancePx;
      const along = b.x === a.x ? 0.5 : clamp((P.x - a.x) / (b.x - a.x), 0, 1);
      const floor = a.y + (b.y - a.y) * along;
      const slack = 0.03 * frame.height + tolerancePx;
      if (P.x >= x0 && P.x <= x1 && P.y <= floor + slack && P.y >= floor - s.h * frame.height - slack) return s;
    } else {
      const b = labelBox(s, frame);
      if (P.x >= b.x - tolerancePx && P.x <= b.x + b.width + tolerancePx && P.y >= b.y - tolerancePx && P.y <= b.y + b.height + tolerancePx) return s;
    }
  }
  return null;
}

/** A clip's drawings with `d` in place of any copy of it (dropped when it has no shapes), in time order. */
export function withDrawing(list: readonly ClipDrawing[] | undefined, d: ClipDrawing): ClipDrawing[] {
  const rest = (list ?? []).filter((x) => x.id !== d.id);
  return (d.shapes.length > 0 ? [...rest, d] : rest).sort((a, b) => a.t - b.t);
}
