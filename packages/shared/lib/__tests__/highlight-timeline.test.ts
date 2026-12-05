import { describe, expect, it } from "vitest";
import { sequenceItems, type HighlightClipItem, type HighlightProjectDoc } from "../highlight-project";
import { buildSequence } from "../highlight-sequence";
import {
  dragBlock,
  laneRows,
  snapBlock,
  MAX_PPS,
  MIN_PPS,
  clampPps,
  fitScale,
  viewAt,
  zoomAtTime,
  zoomBetween,
  rulerLabel,
  rulerStep,
  rulerTicks,
  snapBetweenFrames,
  snapTo,
  splitClip,
  trimLimits,
  zoomAround,
} from "../highlight-timeline";

const clip = (id: string, a: number, b: number, extra: Partial<HighlightClipItem> = {}): HighlightClipItem => ({
  kind: "clip",
  id,
  source: { matchId: "m1", playKey: `m1:${id}`, eventIds: [], anchorEventId: null, anchorAt: null },
  in: a,
  out: b,
  crop: { mode: "manual", keyframes: [{ t: a, cx: 0.4 }, { t: b, cx: 0.6 }] },
  ...extra,
});
const doc = (...items: HighlightClipItem[]): HighlightProjectDoc => ({
  v: 1,
  format: "9:16",
  preset: "game_recap",
  subject: { kind: "player", personKey: "1", name: "P", number: null, teamName: null },
  games: [],
  items,
  music: null,
  audio: { gameVolume: 1 },
  transitions: "cut",
  targetSeconds: 30,
});

describe("zoom", () => {
  /** The second at `x` pixels from the view's left edge. */
  const timeAt = (v: { pps: number; scrollLeft: number }, x: number, pad = 0) => (v.scrollLeft + x - pad) / v.pps;
  /** Where second `t` is, pixels from the view's left edge. */
  const xOf = (v: { pps: number; scrollLeft: number }, t: number, pad = 0) => pad + t * v.pps - v.scrollLeft;

  it("fits the whole video, however long, and stays within its bounds", () => {
    expect(fitScale(30, 632)).toBe(20);
    // A video longer than the closest zoom allows still fits.
    expect(fitScale(10_000, 600)).toBeCloseTo(568 / 10_000, 6);
    expect(fitScale(0.1, 6000)).toBe(MAX_PPS);
  });

  it("goes no further out than the floor it is given", () => {
    expect(clampPps(1)).toBe(MIN_PPS);
    expect(clampPps(5, 12)).toBe(12);
    expect(clampPps(400, 12)).toBe(MAX_PPS);
    expect(zoomAround({ pps: 20, scrollLeft: 0 }, 2, 50, { minPps: 15 }).pps).toBe(15);
  });

  it("keeps the second under the pointer where it is, the padding counted", () => {
    const next = zoomAround({ pps: 20, scrollLeft: 100 }, 40, 200, { pad: 12 });
    expect(timeAt(next, 200, 12)).toBeCloseTo(timeAt({ pps: 20, scrollLeft: 100 }, 200, 12), 9);
    expect(zoomAround({ pps: 20, scrollLeft: 0 }, 10, 50).scrollLeft).toBe(0);
  });

  it("zooms in small steps to the same place as in one", () => {
    let v = { pps: 20, scrollLeft: 300 };
    for (let k = 0; k < 10; k++) v = zoomAround(v, v.pps * 1.1, 250, { pad: 12 });
    const once = zoomAround({ pps: 20, scrollLeft: 300 }, 20 * 1.1 ** 10, 250, { pad: 12 });
    expect(v.pps).toBeCloseTo(once.pps, 9);
    expect(v.scrollLeft).toBeCloseTo(once.scrollLeft, 6);
  });

  it("keeps a playhead in view where it is", () => {
    const view = { pps: 20, scrollLeft: 200 };
    // 18 s sits at 12 + 360 - 200 = 172 px.
    const next = zoomAtTime(view, 60, 18, { width: 600, pad: 12 });
    expect(next.pps).toBe(60);
    expect(xOf(next, 18, 12)).toBeCloseTo(172, 9);
  });

  it("brings a playhead out of view to the middle", () => {
    const view = { pps: 20, scrollLeft: 0 };
    // 50 s is at 1012 px, past a 600 px view.
    const next = zoomAtTime(view, 40, 50, { width: 600, pad: 12 });
    expect(xOf(next, 50, 12)).toBeCloseTo(300, 9);
    // At the start the view can't scroll before 0.
    expect(zoomAtTime({ pps: 20, scrollLeft: 500 }, 40, 1, { width: 600, pad: 12 }).scrollLeft).toBe(0);
  });

  it("moves between two zooms evenly in scale", () => {
    const from = { pps: 10, x: 100 };
    const to = { pps: 40, x: 300 };
    expect(zoomBetween(from, to, 0)).toEqual(from);
    expect(zoomBetween(from, to, 1)).toEqual(to);
    // Halfway in scale is ×2, not the average 25.
    const mid = zoomBetween(from, to, 0.5);
    expect(mid.pps).toBeCloseTo(20, 9);
    expect(mid.x).toBeCloseTo(200, 9);
  });

  it("puts a second at a place in the view", () => {
    expect(viewAt(10, 100, 20, 12)).toEqual({ pps: 20, scrollLeft: 112 });
    expect(viewAt(1, 300, 20, 12).scrollLeft).toBe(0);
  });
});

describe("ruler", () => {
  it("labels a step that leaves room between labels", () => {
    expect(rulerStep(100)).toBe(1);
    expect(rulerStep(20)).toBe(5);
    expect(rulerStep(4)).toBe(30);
  });

  it("puts labelled ticks on the step and small ones between", () => {
    const ticks = rulerTicks(100, 3);
    expect(ticks.filter((t) => t.major).map((t) => t.t)).toEqual([0, 1, 2, 3]);
    expect(ticks.length).toBe(16);
    expect(rulerTicks(10, 20).filter((t) => t.major).map((t) => t.t)).toEqual([0, 10, 20]);
  });

  it("reads like a clock", () => {
    expect([rulerLabel(0), rulerLabel(5), rulerLabel(80), rulerLabel(2.5)]).toEqual(["0:00", "0:05", "1:20", "0:02.5"]);
  });
});

describe("edges", () => {
  it("keeps the start from the video's start and a second before the end", () => {
    expect(trimLimits({ in: 100, out: 106 }, "in")).toEqual({ min: 0, max: 105 });
    expect(trimLimits({ in: 100, out: 106 }, "out", 7200)).toEqual({ min: 101, max: 7200 });
    expect(trimLimits({ in: 100, out: 106 }, "out").max).toBe(Number.POSITIVE_INFINITY);
  });

  it("snaps to the nearest target within reach", () => {
    expect(snapTo(10.04, [10, 12], 0.1)).toBe(10);
    expect(snapTo(10.3, [10, 12], 0.1)).toBe(10.3);
    expect(snapTo(11.05, [11, 11.1], 0.1)).toBe(11.1);
  });
});

describe("splitClip", () => {
  it("cuts between two frames, the first part keeping the id", () => {
    expect(snapBetweenFrames(103.01)).toBe(102.98);
    const out = splitClip(doc(clip("a", 100, 106), clip("b", 200, 204)), "a", 103.01, "a2");
    expect(out.items.map((i) => [i.id, (i as HighlightClipItem).in, (i as HighlightClipItem).out])).toEqual([
      ["a", 100, 102.98],
      ["a2", 102.98, 106],
      ["b", 200, 204],
    ]);
    expect((out.items[1] as HighlightClipItem).crop).toEqual((out.items[0] as HighlightClipItem).crop);
  });

  it("plays exactly as long as the whole, straight through", () => {
    const whole = doc(clip("a", 100, 106));
    const split = splitClip(whole, "a", 103, "a2");
    const seq = buildSequence(sequenceItems(split));
    expect(seq.duration).toBeCloseTo(buildSequence(sequenceItems(whole)).duration, 6);
  });

  it("won't leave a sliver", () => {
    const d = doc(clip("a", 100, 106));
    expect(splitClip(d, "a", 100.1, "x")).toBe(d);
    expect(splitClip(d, "a", 105.9, "x")).toBe(d);
    expect(splitClip(d, "nope", 103, "x")).toBe(d);
  });
});

describe("blocks attached to the track", () => {
  const bounds = { min: 10, max: 20, minLength: 0.5 };
  it("moves a block whole, its length kept, stopped at the bounds", () => {
    expect(dragBlock([12, 14], "move", 3, bounds)).toEqual([15, 17]);
    expect(dragBlock([12, 14], "move", 30, bounds)).toEqual([18, 20]);
    expect(dragBlock([12, 14], "move", -30, bounds)).toEqual([10, 12]);
  });
  it("trims one end, never past the bound or closer than the shortest length to the other end", () => {
    expect(dragBlock([12, 14], "start", -1, bounds)).toEqual([11, 14]);
    expect(dragBlock([12, 14], "start", 5, bounds)).toEqual([13.5, 14]);
    expect(dragBlock([12, 14], "start", -5, bounds)).toEqual([10, 14]);
    expect(dragBlock([12, 14], "end", 9, bounds)).toEqual([12, 20]);
    expect(dragBlock([12, 14], "end", -9, bounds)).toEqual([12, 12.5]);
  });
  it("snaps the moving end, or the nearer end of a block moved whole", () => {
    expect(snapBlock([12.1, 14], "start", [12], 0.2)).toEqual({ range: [12, 14], at: 12 });
    expect(snapBlock([12, 14.15], "end", [14, 16], 0.2)).toEqual({ range: [12, 14], at: 14 });
    expect(snapBlock([12.3, 14.05], "move", [12, 14], 0.4)).toEqual({ range: [12.25, 14], at: 14 });
    expect(snapBlock([12.5, 14.5], "move", [20], 0.4)).toEqual({ range: [12.5, 14.5], at: null });
  });
});

describe("the Effects lane's rows", () => {
  it("keeps effects apart on one row and stacks those that share a moment", () => {
    const rows = laneRows([
      { id: "slow", from: 10, to: 12 },
      { id: "zoom", from: 11, to: 13 },
      { id: "freeze", from: 14, to: 14.1 },
      { id: "late", from: 12.5, to: 13.5 },
    ]);
    expect(rows.get("slow")).toBe(0);
    expect(rows.get("zoom")).toBe(1);
    expect(rows.get("late")).toBe(0);
    expect(rows.get("freeze")).toBe(0);
    expect(Math.max(...laneRows([{ id: "a", from: 0, to: 5 }, { id: "b", from: 1, to: 4 }, { id: "c", from: 2, to: 3 }, { id: "d", from: 2, to: 3 }], 3).values())).toBe(2);
  });
});
