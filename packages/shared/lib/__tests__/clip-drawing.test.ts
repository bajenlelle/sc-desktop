import { describe, expect, it } from "vitest";
import { cropWidthFrac } from "../crop-path";
import {
  visionEdge,
  visionParts,
  visionSpreadAt,
  visionWidth,
  VISION_SPREADS,
  carryName,
  drawingOrder,
  tiedSpot,
  arrowHead,
  arrowParts,
  arrowPolyline,
  clampShape,
  drawingMetrics,
  drawingShapeKey,
  drawingIntro,
  drawingStep,
  drawingParts,
  drawingTurns,
  hitTest,
  lampGeometry,
  labelBox,
  labelFont,
  mapPoints,
  parseDrawingShape,
  namePlace,
  plateParts,
  plateText,
  RING_LOOP,
  ringGeometry,
  standingAt,
  standingRadius,
  stepDraw,
  steppedIn,
  pointsToPath,
  screenBar,
  shaftPolyline,
  spotlightEllipse,
  SPOTLIGHT_DEFAULT_R,
  toCropFrame,
  zigzag,
  zoneParts,
  type DrawingPoint,
  type DrawingShape,
} from "../clip-drawing";

const F = { width: 1280, height: 720 };
const p = (x: number, y: number): DrawingPoint => ({ x, y });
type Arrow = Extract<DrawingShape, { kind: "arrow" }>;
const arrow = (kind: Arrow["arrow"], extra: Partial<Arrow> = {}): Arrow => ({
  kind: "arrow",
  id: kind,
  arrow: kind,
  from: p(0.1, 0.5),
  to: p(0.6, 0.5),
  ...extra,
});
const cut = arrow("cut");
const screen = arrow("screen");
const dribble = arrow("dribble");
const spot: DrawingShape = { kind: "spotlight", id: "spot", at: p(0.5, 0.5), r: SPOTLIGHT_DEFAULT_R };

function expectNear(actual: DrawingPoint, x: number, y: number) {
  expect(actual.x).toBeCloseTo(x);
  expect(actual.y).toBeCloseTo(y);
}

describe("drawingMetrics", () => {
  it("scales the metrics with the frame height and floors the stroke at 2 px", () => {
    expect(drawingMetrics(F).stroke).toBeCloseTo(5.76);
    expect(drawingMetrics(F).headLength).toBeCloseTo(18.432);
    expect(drawingMetrics({ width: 390, height: 219 }).stroke).toBe(2);
  });
});

describe("arrows", () => {
  it("a straight arrow is its two end points in pixels", () => {
    const pts = arrowPolyline(cut, F);
    expect(pts).toHaveLength(2);
    expectNear(pts[0], 128, 360);
    expectNear(pts[1], 768, 360);
  });

  it("a bent arrow bows to the left normal by bend × chord", () => {
    const pts = arrowPolyline({ ...cut, bend: 0.5 }, F);
    expect(pts).toHaveLength(25);
    expectNear(pts[12], 448, 200);
    expectNear(pts[0], 128, 360);
    expectNear(pts[24], 768, 360);
  });

  it("the shaft stops at the head's base", () => {
    expect(shaftPolyline(arrowPolyline(cut, F), drawingMetrics(F), true).at(-1)!.x).toBeCloseTo(749.568);
    expect(shaftPolyline(arrowPolyline(screen, F), drawingMetrics(F), false).at(-1)!.x).toBeCloseTo(768);
  });

  it("the head points along the last segment, and a screen has none", () => {
    const h = arrowHead(arrowPolyline(cut, F), drawingMetrics(F))!;
    expectNear(h.tip, 768, 360);
    expect(h.base.x).toBeCloseTo(749.568);
    expect(h.left.y).toBeCloseTo(350.784);
    expect(h.right.y).toBeCloseTo(369.216);
    expect(arrowHead(arrowPolyline(screen, F), drawingMetrics(F), "screen")).toBeNull();
  });

  it("the screen bar stands across the end, four strokes long", () => {
    const [a, b] = screenBar(arrowPolyline(screen, F), drawingMetrics(F));
    expectNear(a, 768, 348.48);
    expectNear(b, 768, 371.52);
  });

  it("a dribble zigzags within its amplitude and ends straight", () => {
    const m = drawingMetrics(F);
    const z = zigzag(shaftPolyline(arrowPolyline(dribble, F), m, true), m);
    expectNear(z[0], 128, 360);
    expect(Math.max(...z.map((q) => Math.abs(q.y - 360)))).toBeCloseTo(6.912);
    expect(z.at(-1)!.y).toBeCloseTo(360);
    expect(z.at(-1)!.x).toBeCloseTo(749.568);
  });

  it("formats a path with at most two decimals", () => {
    expect(pointsToPath([p(1, 2), p(3.456, 4)])).toBe("M1 2 L3.46 4");
  });
});

describe("the lamp", () => {
  type Spot = Extract<DrawingShape, { kind: "spotlight" }>;
  const lamp: Spot = { kind: "spotlight", id: "lamp", ...standingAt(p(0.5, 0.8), 0.1), look: "lamp" };

  it("lands its light where it was clicked, the player inside the circle older apps draw", () => {
    const { pool } = lampGeometry(lamp, F);
    expect(pool.cx).toBeCloseTo(640);
    expect(pool.cy).toBeCloseTo(576);
    const e = spotlightEllipse(lamp, F);
    expect(e.cy + e.ry).toBeCloseTo(pool.cy);
  });

  it("keeps its feet when the size asked for is past a limit", () => {
    const big = standingAt(p(0.5, 0.8), 5);
    expect(big.r).toBe(0.3);
    expect(big.at.y + big.r).toBeCloseTo(0.8);
  });

  it("falls from the top of the frame, its layers narrowing and taking the dimming away evenly", () => {
    const { layers } = lampGeometry(lamp, F);
    let left = 1;
    const steps = layers.map((l) => {
      expect(l.points[0].y).toBe(0);
      const before = left;
      left *= 1 - l.cover;
      return before - left;
    });
    expect(left).toBeCloseTo(0);
    for (const step of steps) expect(step).toBeCloseTo(1 / layers.length);
    const widths = layers.map((l) => l.points[1].x - l.points[0].x);
    expect([...widths].sort((a, b) => b - a)).toEqual(widths);
  });

  it("reads its size back from the pool's edge", () => {
    expect(standingRadius("lamp", lampGeometry(lamp, F).pool.rx, F)).toBeCloseTo(0.1);
  });

  it("is picked by its player and by its light on the floor", () => {
    expect(hitTest([lamp], p(0.5, 0.7), F, 0)?.id).toBe("lamp");
    expect(hitTest([lamp], p(0.54, 0.8), F, 0)?.id).toBe("lamp");
    expect(hitTest([{ ...lamp, look: undefined }], p(0.54, 0.8), F, 0)).toBeNull();
    expect(hitTest([lamp], p(0.5, 0.2), F, 0)).toBeNull();
  });

  it("has its own key, and is kept by a report that knows the look", () => {
    expect(drawingShapeKey(lamp)).toBe("s:0.500:0.700:0.100:lamp");
    expect(parseDrawingShape(lamp, "lamp")).toMatchObject({ look: "lamp" });
    expect(parseDrawingShape({ ...lamp, look: "laser" }, "lamp")).not.toHaveProperty("look");
  });
});

describe("the ring", () => {
  type Spot = Extract<DrawingShape, { kind: "spotlight" }>;
  const ring: Spot = { kind: "spotlight", id: "ring", ...standingAt(p(0.5, 0.8), 0.1), look: "ring", color: "red", flat: 0.4 };

  it("lies where the player stands, as flat as it was set", () => {
    const { floor } = ringGeometry(ring, F);
    expect(floor.cy).toBeCloseTo(576);
    expect(floor.ry / floor.rx).toBeCloseTo(0.4);
    expect(standingRadius("ring", floor.rx, F)).toBeCloseTo(0.1);
  });

  it("turns, and is back where it was after one loop", () => {
    const at = (t: number) => ringGeometry(ring, F, t).parts;
    const flat = (t: number) => at(t).flatMap((x) => x.points.flatMap((q) => [q.x, q.y]));
    expect(flat(0.4)).not.toEqual(flat(0));
    expect(at(0.4).slice(0, 2)).toEqual(at(0).slice(0, 2));
    const [a, b] = [flat(0.4), flat(0.4 + RING_LOOP)];
    expect(b).toHaveLength(a.length);
    b.forEach((v, i) => expect(v).toBeCloseTo(a[i]));
    expect(drawingTurns([cut, ring])).toBe(true);
    expect(drawingTurns([cut, spot])).toBe(false);
  });

  it.each([0, 0.3, 0.7, 1.1, 1.5])("is open behind the player and closed in front (%s s)", (t) => {
    const { floor, parts } = ringGeometry(ring, F, t);
    const behind = parts.flatMap((x) => x.points).filter((q) => q.y < floor.cy - 0.5 * floor.ry && Math.abs(q.x - floor.cx) < 0.25 * floor.rx);
    expect(behind).toEqual([]);
    expect(Math.max(...parts[1].points.map((q) => q.y))).toBeCloseTo(floor.cy + floor.ry, 0);
    expect(parts[1].fill).toBe("#FF453A");
  });

  it("is picked on the floor, so a player behind it can have one too", () => {
    expect(hitTest([ring], p(0.5, 0.8), F, 0)?.id).toBe("ring");
    expect(hitTest([ring], p(0.5, 0.7), F, 0)).toBeNull();
  });

  it("keeps its tilt within limits, and its colour and tilt in its key and in a report", () => {
    expect(clampShape({ ...ring, flat: 3 })).toMatchObject({ flat: 0.7 });
    expect(drawingShapeKey(ring)).toBe("s:0.500:0.700:0.100:ring:red:0.400");
    expect(parseDrawingShape(ring, "ring")).toMatchObject({ look: "ring", color: "red", flat: 0.4 });
    expect(parseDrawingShape({ ...ring, color: "pink", flat: "x" }, "ring")).toEqual({ kind: "spotlight", id: "ring", at: ring.at, r: ring.r, look: "ring" });
    expect(parseDrawingShape({ ...ring, look: "lamp" }, "ring")).not.toHaveProperty("color");
  });
});

describe("the zone and the wall", () => {
  type Zone = Extract<DrawingShape, { kind: "zone" }>;
  const link: Zone = { kind: "zone", id: "z", at: p(0.2, 0.5), more: [p(0.6, 0.5)], color: "blue" };
  const zone: Zone = { ...link, more: [p(0.6, 0.8), p(0.6, 0.5), p(0.2, 0.8)] };
  const wall: DrawingShape = { kind: "wall", id: "w", at: p(0.3, 0.6), to: p(0.5, 0.7), h: 0.2, color: "red" };

  it("two players are a line, more cover the ground between them without crossing", () => {
    expect(zoneParts(link, F).some((x) => x.opacity === 0.3)).toBe(false);
    const ground = zoneParts(zone, F)[0];
    const pts = ground.outlines[0];
    const area = Math.abs(pts.reduce((a, q, i) => a + q.x * pts[(i + 1) % 4].y - pts[(i + 1) % 4].x * q.y, 0)) / 2;
    expect(area).toBeCloseTo(512 * 216);
  });

  it("are picked by their own tools, the zone by its line and players and the wall anywhere on it", () => {
    expect(hitTest([link], p(0.4, 0.5), F, 4)?.id).toBe("z");
    expect(hitTest([zone], p(0.4, 0.65), F, 4)).toBeNull();
    expect(hitTest([zone], p(0.2, 0.8), F, 4)?.id).toBe("z");
    expect(hitTest([link], p(0.4, 0.5), F, 4, { zones: false })).toBeNull();
    expect(hitTest([wall], p(0.4, 0.55), F, 4)?.id).toBe("w");
    expect(hitTest([wall], p(0.4, 0.3), F, 4)).toBeNull();
    expect(hitTest([wall], p(0.4, 0.55), F, 4, { walls: false })).toBeNull();
  });

  it("survive a report, held to their limits, and anything malformed is dropped", () => {
    expect(parseDrawingShape(zone, "z")).toEqual({ ...zone, text: "" });
    expect(parseDrawingShape(wall, "w")).toEqual({ ...wall, text: "" });
    expect(parseDrawingShape({ ...wall, h: 9 }, "w")).toMatchObject({ h: 0.6 });
    expect(parseDrawingShape({ ...zone, more: Array(20).fill(p(2, 0.1)) }, "z")).toMatchObject({ more: Array(7).fill(p(1, 0.1)) });
    expect(parseDrawingShape({ ...zone, more: [] }, "z")).toBeNull();
    expect(parseDrawingShape({ ...zone, more: [null] }, "z")).toBeNull();
    expect(drawingShapeKey(link)).toBe("z:0.200:0.500:0.600:0.500:blue");
    expect(drawingShapeKey(wall)).toBe("w:0.300:0.600:0.500:0.700:0.200:red");
  });

  it("move as a whole", () => {
    const moved = mapPoints(zone, (q) => p(q.x + 0.1, q.y));
    expect(moved.kind === "zone" && moved.more[0].x).toBeCloseTo(0.7);
    expect(mapPoints(wall, () => p(0, 0))).toMatchObject({ at: p(0, 0), to: p(0, 0), h: 0.2 });
  });
});

describe("drawing out", () => {
  const all = (parts: ReturnType<typeof arrowParts>) => parts.flatMap((x) => x.outlines.flat());
  const reach = (drawn: number) => Math.max(...arrowParts(cut, F, drawn).at(-1)!.outlines.flat().map((q) => q.x));

  it("an arrow grows from its start to its tip, thin behind and wide in front", () => {
    expect(arrowParts(cut, F, 0)).toEqual([]);
    expect(reach(0.5)).toBeCloseTo(448);
    expect(reach(1)).toBeCloseTo(768);
    const shaft = arrowParts(cut, F).at(-1)!.outlines[0];
    const tall = (x: number) => { const ys = shaft.filter((q) => Math.abs(q.x - x) < 1).map((q) => q.y); return Math.max(...ys) - Math.min(...ys); };
    expect(tall(Math.max(...shaft.map((q) => q.x)))).toBeGreaterThan(2 * tall(128));
  });

  it.each(["cut", "pass", "screen", "dribble"] as const)("a %s is whole numbers of points at every stage, also one shorter than its head", (kind) => {
    for (const drawn of [0.01, 0.3, 0.75, 1]) {
      for (const a of [arrow(kind, { bend: 0.4 }), arrow(kind, { to: p(0.105, 0.5) })]) {
        expect(all(arrowParts(a, F, drawn)).every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))).toBe(true);
      }
    }
  });

  it("is over within the shortest hold however much is drawn, and nothing shows before it starts", () => {
    expect(drawingIntro([spot])).toBe(0);
    expect(drawingIntro([cut])).toBe(0.5);
    expect(drawingIntro(Array(40).fill(cut))).toBeLessThan(1);
    expect(drawingParts([cut, screen], F, { turn: 0, since: 0 })).toEqual([]);
    expect(drawingParts([cut, screen], F, { turn: 0, since: drawingIntro([cut, screen]) })).toEqual(drawingParts([cut, screen], F));
  });
});

describe("one by one", () => {
  const shapes = [spot, cut, screen, dribble];

  it("shares the hold out evenly, and only when asked for and with something to order", () => {
    expect(drawingStep({ hold: 4, shapes, stepped: true })).toBe(1);
    expect(drawingStep({ hold: 4, shapes })).toBeUndefined();
    expect(drawingStep({ hold: 4, shapes: [cut], stepped: true })).toBeUndefined();
    expect(drawingStep({ hold: 400, shapes, stepped: true })).toBe(2.5);
  });

  it("has each shape done before the next one starts, and the last before the hold ends", () => {
    for (const hold of [1, 4, 10]) {
      for (const n of [2, 5, 40]) {
        const many = Array.from({ length: n }, (_, i) => ({ ...cut, id: `a${i}` }));
        const step = drawingStep({ hold, shapes: many, stepped: true })!;
        expect(stepDraw(step)).toBeLessThanOrEqual(step);
        expect(drawingIntro(many, step)).toBeLessThanOrEqual(hold + 1e-9);
      }
    }
  });

  it("counts spotlights and labels as steps, so an arrow waits for the one before it", () => {
    const at = (since: number) => drawingParts(shapes, F, { turn: 0, since, step: 1 });
    expect(at(0.9)).toEqual([]);
    expect(at(1.9)).toEqual(arrowParts(cut, F));
    expect(at(2.9)).toEqual([...arrowParts(cut, F), ...arrowParts(screen, F)]);
    expect(at(4)).toEqual(drawingParts(shapes, F));
  });

  it("shows a shape at once when nothing may move, still in its turn", () => {
    expect(steppedIn(1, { turn: 0, since: 0.99, step: 1, still: true })).toBe(0);
    expect(steppedIn(1, { turn: 0, since: 1, step: 1, still: true })).toBe(1);
    expect(steppedIn(1, { turn: 0, since: 1, step: 1 })).toBe(0);
    expect(steppedIn(1, { turn: 0, since: 0 })).toBe(1);
  });
});

describe("spotlightEllipse", () => {
  it("is an upright ellipse sized by the frame height", () => {
    const e = spotlightEllipse(spot as Extract<DrawingShape, { kind: "spotlight" }>, F);
    expect(e.cx).toBeCloseTo(640);
    expect(e.cy).toBeCloseTo(360);
    expect(e.rx).toBeCloseTo(48.96);
    expect(e.ry).toBeCloseTo(61.2);
  });
});

describe("clampShape", () => {
  it("keeps a shape inside the frame and its limits", () => {
    expect(clampShape({ kind: "spotlight", id: "s", at: p(-0.1, 1.2), r: 0.5 })).toEqual({ kind: "spotlight", id: "s", at: p(0, 1), r: 0.3 });
    expect(clampShape({ kind: "spotlight", id: "s", at: p(0.5, 0.5), r: 0.01 })).toMatchObject({ r: 0.04 });
    expect(clampShape({ ...cut, bend: 2 })).toMatchObject({ bend: 1 });
    expect(clampShape({ ...cut, to: p(1.5, -1) })).toMatchObject({ to: p(1, 0) });
    expect(clampShape({ kind: "text", id: "t", at: p(0.5, 0.5), text: ` ${"a".repeat(60)} ` })).toMatchObject({ text: "a".repeat(40) });
  });
});

describe("toCropFrame", () => {
  it("maps into the crop window, clamped at the frame's edge like the export", () => {
    const cw = cropWidthFrac(16, 9);
    expectNear(toCropFrame(p(0.5, 0.3), 0.5), 0.5, 0.3);
    expect(toCropFrame(p(0.5 - cw / 2, 0.3), 0.5).x).toBeCloseTo(0);
    expect(toCropFrame(p(0.05, 0.3), 0).x).toBeCloseTo(0.05 / cw);
    expect(toCropFrame(p(1, 0.3), 1).x).toBeCloseTo(1);
  });
});

describe("hitTest", () => {
  it("returns the topmost shape near the point", () => {
    expect(hitTest([spot, cut], p(0.3, 0.505), F, 0)?.id).toBe(cut.id);
    expect(hitTest([spot, cut], p(0.5, 0.5), F, 0)?.id).toBe(cut.id);
    expect(hitTest([cut, spot], p(0.5, 0.5), F, 0)?.id).toBe(spot.id);
    expect(hitTest([spot, cut], p(0.9, 0.9), F, 0)).toBeNull();
  });

  it("can leave spotlights out, so an arrow or a label starts on the spotlighted player", () => {
    expect(hitTest([spot], p(0.5, 0.5), F, 0, { spotlights: false })).toBeNull();
    expect(hitTest([cut, spot], p(0.5, 0.5), F, 0, { spotlights: false })?.id).toBe(cut.id);
    expect(hitTest([cut, spot], p(0.5, 0.5), F, 0)?.id).toBe(spot.id);
  });

  it("finds a label by its pill", () => {
    const label: DrawingShape = { kind: "text", id: "t", at: p(0.2, 0.2), text: "Help side" };
    expect(hitTest([label], p(0.2, 0.2), F, 0)?.id).toBe("t");
    expect(hitTest([label], p(0.2, 0.4), F, 0)).toBeNull();
  });
});

describe("name plates", () => {
  const plate = (player: { name: string; number: string | null }): Extract<DrawingShape, { kind: "text" }> => ({ kind: "text", id: "n", at: p(0.2, 0.2), ...plateText(player) });

  it("keeps the number apart and the whole plate in its text, for apps that only know labels", () => {
    expect(plate({ name: "Ida Andersson", number: "7" })).toMatchObject({ text: "#7 Ida Andersson", number: "7" });
    expect(plateParts(plate({ name: "Ida Andersson", number: "00" }))).toEqual({ number: "00", name: "Ida Andersson" });
    expect(plate({ name: "Ida Andersson", number: null })).toMatchObject({ text: "Ida Andersson", number: "" });
    expect(plateParts(plate({ name: "Ida Andersson", number: null }))).toBeNull();
    expect(plateParts({ kind: "text", id: "t", at: p(0, 0), text: "#7 Ida Andersson" })).toBeNull();
  });

  it("has a size of its own, within limits, that is kept and drawn", () => {
    const s = { ...plate({ name: "Ida Andersson", number: "7" }), scale: 0.5 };
    expect(parseDrawingShape(JSON.parse(JSON.stringify(s)), "n")).toEqual(s);
    expect(clampShape({ ...s, scale: 0.01 })).toMatchObject({ scale: 0.4 });
    expect(clampShape({ ...s, scale: 9 })).toMatchObject({ scale: 2 });
    expect(drawingShapeKey(s)).not.toBe(drawingShapeKey({ ...s, scale: 0.6 }));
    expect(labelFont(s, drawingMetrics(F))).toBeCloseTo(drawingMetrics(F).labelFont / 2);
    expect(labelFont({ ...s, scale: 0.4 }, drawingMetrics({ width: 320, height: 180 }))).toBe(6);
  });

  describe("on a spotlight", () => {
    const ring: Extract<DrawingShape, { kind: "spotlight" }> = { kind: "spotlight", id: "r", at: p(0.5, 0.5), r: 0.1, look: "ring" };
    const name = { ...plate({ name: "Ida Andersson", number: "7" }), tied: true as const };
    const under = { ...name, at: namePlace(ring, name) };
    const moved = (r: typeof ring, dx: number, dy: number) => ({ ...r, at: p(r.at.x + dx, r.at.y + dy) });

    it("goes just under each look, and stays whole inside the frame", () => {
      for (const look of ["ring", "lamp", undefined] as const) {
        const at = namePlace({ ...ring, look }, name);
        expect(at.x).toBe(0.5);
        expect(at.y).toBeGreaterThan(0.6);
        expect(at.y).toBeLessThan(0.72);
      }
      const corner = namePlace({ ...ring, at: p(0, 0.95) }, name);
      expect(corner.x).toBeGreaterThan(0.02);
      // No room under it: over it, so neither hides the other.
      expect(corner.y).toBeLessThan(0.97);
    });

    it("belongs to the spotlight right before it, and to nothing else", () => {
      expect(tiedSpot([ring, name], 1)).toBe(ring);
      expect(tiedSpot([ring, cut, name], 2)).toBeUndefined();
      expect(tiedSpot([ring, { ...name, tied: undefined }], 1)).toBeUndefined();
    });

    it("follows a move and a new size at its own place, back from the frame's edge too", () => {
      const low = moved(ring, 0, 0.4);
      const [, atEdge] = carryName([ring, under], [low, under], "r");
      expect(atEdge).toMatchObject({ at: namePlace(low, under) });
      expect(carryName([ring, under], [ring, atEdge], "r")[1]).toMatchObject({ at: under.at });
      const big = { ...ring, r: 0.2 };
      expect(carryName([ring, under], [big, under], "r")[1]).toMatchObject({ at: namePlace(big, under) });
      const large = { ...under, scale: 2 };
      expect(carryName([ring, under], [ring, large], "n")[1]).toMatchObject({ at: namePlace(ring, large) });
    });

    it("keeps the place the coach gave it, as far from the spotlight", () => {
      const put = { ...name, at: p(0.7, 0.3) };
      const [, after] = carryName([ring, put], [moved(ring, 0.1, 0.1), put], "r");
      expect((after as typeof put).at.x).toBeCloseTo(0.8);
      expect((after as typeof put).at.y).toBeCloseTo(0.4);
      expect(carryName([ring, put], [ring, { ...put, scale: 2 }], "n")[1]).toMatchObject({ at: put.at });
    });

    it("comes with its spotlight when the shapes come one by one", () => {
      const shapes = [ring, under, cut, { ...ring, id: "r2" }, { ...under, id: "n2" }];
      expect(drawingOrder(shapes)).toEqual([0, 0, 1, 2, 2]);
      expect(drawingStep({ hold: 6, shapes, stepped: true })).toBe(2);
      expect(drawingStep({ hold: 6, shapes: [ring, under], stepped: true })).toBeUndefined();
      expect(drawingIntro(shapes, 2)).toBe(4.5);
      expect(drawingParts(shapes, F, { turn: 0, since: 1.9, step: 2 })).toEqual(drawingParts([ring], F));
    });

    it("is read back tied", () => {
      expect(parseDrawingShape(JSON.parse(JSON.stringify(under)), "n")).toEqual(under);
      expect(drawingShapeKey(under)).not.toBe(drawingShapeKey({ ...under, tied: undefined }));
    });
  });

  it("is read back as a plate, and told from a label that says the same", () => {
    const s = plate({ name: "Ida Andersson", number: "7" });
    expect(parseDrawingShape(JSON.parse(JSON.stringify(s)), "n")).toEqual(s);
    expect(parseDrawingShape({ ...s, number: "seven" }, "n")).toMatchObject({ number: "" });
    expect(drawingShapeKey(s)).not.toBe(drawingShapeKey({ ...s, number: undefined }));
  });
});

describe("drawingShapeKey", () => {
  it("names a shape by its fields in a fixed order, at three decimals, whatever order its keys come in", () => {
    const a: DrawingShape = { kind: "arrow", id: "x", arrow: "pass", from: p(0.1, 0.5), to: p(0.6, 0.5), bend: 0.25, color: "red" };
    const reordered = JSON.parse('{"to":{"y":0.5,"x":0.6},"color":"red","bend":0.25,"from":{"y":0.5,"x":0.1},"arrow":"pass","id":"y","kind":"arrow"}');
    expect(drawingShapeKey(a)).toBe("a:pass:0.100:0.500:0.600:0.500:0.250:red");
    expect(drawingShapeKey(reordered)).toBe(drawingShapeKey(a));
    expect(drawingShapeKey({ kind: "spotlight", id: "s", at: p(0.5, 0.25), r: 0.085 })).toBe("s:0.500:0.250:0.085");
    expect(drawingShapeKey({ kind: "text", id: "t", at: p(0.2, 0.2), text: "Help side" })).toBe("t:0.200:0.200::Help side");
  });
});

describe("parseDrawingShape", () => {
  it("reads each kind of shape and gives it the id it is handed", () => {
    expect(parseDrawingShape({ kind: "spotlight", at: { x: 0.5, y: 0.4 }, r: 0.1 }, "s1")).toEqual({ kind: "spotlight", id: "s1", at: p(0.5, 0.4), r: 0.1 });
    expect(parseDrawingShape({ kind: "arrow", arrow: "screen", from: { x: 0.1, y: 0.2 }, to: { x: 0.3, y: 0.4 }, bend: -0.5, color: "blue" }, "s2")).toEqual({
      kind: "arrow",
      id: "s2",
      arrow: "screen",
      from: p(0.1, 0.2),
      to: p(0.3, 0.4),
      bend: -0.5,
      color: "blue",
    });
    expect(parseDrawingShape({ kind: "text", at: { x: 0.2, y: 0.8 }, text: " Help side ", color: "white" }, "s3")).toEqual({ kind: "text", id: "s3", at: p(0.2, 0.8), text: "Help side", color: "white" });
  });

  it("keeps a shape inside the frame and its limits, like the editor", () => {
    expect(parseDrawingShape({ kind: "spotlight", at: { x: -1, y: 2 }, r: 9 }, "s")).toEqual({ kind: "spotlight", id: "s", at: p(0, 1), r: 0.3 });
    expect(parseDrawingShape({ kind: "arrow", arrow: "cut", from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, bend: 4 }, "s")).toMatchObject({ bend: 1 });
    expect((parseDrawingShape({ kind: "text", at: { x: 0.5, y: 0.5 }, text: "x".repeat(60) }, "s") as { text: string }).text).toHaveLength(40);
  });

  it("drops what it can't draw and leaves out a colour it doesn't know", () => {
    expect(parseDrawingShape(null, "s")).toBeNull();
    expect(parseDrawingShape("spotlight", "s")).toBeNull();
    expect(parseDrawingShape({ kind: "circle", at: { x: 0.5, y: 0.5 }, r: 0.1 }, "s")).toBeNull();
    expect(parseDrawingShape({ kind: "spotlight", at: { x: Number.NaN, y: 0.5 }, r: 0.1 }, "s")).toBeNull();
    expect(parseDrawingShape({ kind: "spotlight", at: { x: 0.5, y: 0.5 } }, "s")).toBeNull();
    expect(parseDrawingShape({ kind: "arrow", arrow: "lob", from: { x: 0, y: 0 }, to: { x: 1, y: 1 } }, "s")).toBeNull();
    expect(parseDrawingShape({ kind: "arrow", arrow: "cut", from: { x: 0, y: 0 }, to: "1,1" }, "s")).toBeNull();
    expect(parseDrawingShape({ kind: "arrow", arrow: "cut", from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, bend: "lots" }, "s")).toBeNull();
    expect(parseDrawingShape({ kind: "text", at: { x: 0.5, y: 0.5 }, text: "   " }, "s")).toBeNull();
    expect(parseDrawingShape({ kind: "text", at: { x: 0.5, y: 0.5 }, text: 7 }, "s")).toBeNull();
    expect(parseDrawingShape({ kind: "arrow", arrow: "cut", from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, color: "pink" }, "s")).toEqual({
      kind: "arrow",
      id: "s",
      arrow: "cut",
      from: p(0, 0),
      to: p(1, 1),
    });
  });
});

describe("field of view", () => {
  const look: Extract<DrawingShape, { kind: "vision" }> = { kind: "vision", id: "v", at: p(0.3, 0.7), to: p(0.6, 0.6), spread: VISION_SPREADS.medium };

  it("is strongest at the player and fans out to where they look", () => {
    const parts = visionParts(look, F);
    const reach = (k: number) => Math.max(...parts[k].outlines[0].map((q) => q.x));
    expect(reach(2)).toBeLessThan(reach(parts.length - 2));
    expect(reach(0)).toBeCloseTo(reach(parts.length - 2));
    // The middle of the outermost fan's edge is where the player looks.
    const outer = parts[parts.length - 2].outlines[0];
    expect(Math.min(...outer.map((q) => Math.hypot(q.x - 0.6 * F.width, q.y - 0.6 * F.height)))).toBeLessThan(1);
    expect(visionParts(look, F, 0.5).length).toBe(parts.length);
  });

  it("is picked on the floor it covers, not beside it, and only with its tool", () => {
    expect(hitTest([look], p(0.5, 0.64), F, 4)).toBe(look);
    expect(hitTest([look], p(0.5, 0.3), F, 4)).toBeNull();
    expect(hitTest([look], p(0.7, 0.58), F, 4)).toBeNull();
    expect(hitTest([look], p(0.5, 0.64), F, 4, { visions: false })).toBeNull();
  });

  it("widens to its edge handle, within limits", () => {
    expect(visionSpreadAt(look, visionEdge(look, F), F)).toBeCloseTo(look.spread);
    expect(visionSpreadAt(look, { x: 0.3 * F.width, y: 0.1 * F.height }, F)).toBe(0.9);
    expect(visionWidth(VISION_SPREADS.wide)).toBe("wide");
    expect(visionWidth(0.42)).toBeUndefined();
  });

  it("is kept, read back and named by what is drawn", () => {
    expect(clampShape({ ...look, spread: 5 })).toMatchObject({ spread: 0.9 });
    expect(parseDrawingShape(JSON.parse(JSON.stringify({ ...look, color: "red", flat: 0.4 })), "v")).toEqual({ ...look, color: "red", flat: 0.4, text: "" });
    expect(parseDrawingShape({ ...look, spread: "wide" }, "v")).toBeNull();
    expect(drawingShapeKey(look)).not.toBe(drawingShapeKey({ ...look, spread: 0.4 }));
    expect(drawingParts([look], F, { turn: 0, since: 0 })).toEqual([]);
    expect(drawingParts([look], F)).toEqual(visionParts(look, F));
  });
});

describe("released apps", () => {
  // Released desktops (2.1.0 and before) pick any kind they don't know as a label: their hitTest's last branch measures
  // it with labelBox, which reads `text`. Without one, every mouse move in Draw mode threw.
  const zone: DrawingShape = { kind: "zone", id: "z", at: p(0.2, 0.5), more: [p(0.6, 0.5)] };
  const wall: DrawingShape = { kind: "wall", id: "w", at: p(0.3, 0.6), to: p(0.5, 0.7), h: 0.2 };
  const look: DrawingShape = { kind: "vision", id: "v", at: p(0.4, 0.8), to: p(0.6, 0.7), spread: 0.35 };

  it("find an empty text on a zone, a wall and a field of view, however they were made", () => {
    for (const s of [zone, wall, look]) {
      expect(clampShape(s)).toMatchObject({ text: "" });
      expect(parseDrawingShape(s, s.id)).toMatchObject({ text: "" });
      expect(mapPoints(clampShape(s), (q) => q)).toMatchObject({ text: "" });
    }
  });

  it("can measure them as a label without throwing", () => {
    for (const s of [zone, wall, look]) {
      const box = labelBox(clampShape(s) as never, F);
      expect(Number.isFinite(box.width) && Number.isFinite(box.height)).toBe(true);
    }
  });

  it("leaves the shapes' keys as they were", () => {
    for (const s of [zone, wall, look]) expect(drawingShapeKey(clampShape(s))).toBe(drawingShapeKey(s));
  });
});
