import { describe, expect, it } from "vitest";
import { sequenceItems, type HighlightClipItem, type HighlightProjectDoc } from "../highlight-project";
import { buildSequence } from "../highlight-sequence";
import {
  MAX_PPS,
  MIN_PPS,
  fitScale,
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
  it("fits the whole video and stays within its bounds", () => {
    expect(fitScale(30, 632)).toBe(20);
    expect(fitScale(10_000, 600)).toBe(MIN_PPS);
    expect(fitScale(0.1, 6000)).toBe(MAX_PPS);
  });

  it("keeps the second under the pointer where it is", () => {
    const next = zoomAround({ pps: 20, scrollLeft: 100 }, 40, 200);
    // 15 s was under the pointer: (100 + 200) / 20.
    expect((next.scrollLeft + 200) / next.pps).toBeCloseTo(15, 6);
    expect(zoomAround({ pps: 20, scrollLeft: 0 }, 10, 50).scrollLeft).toBe(0);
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
