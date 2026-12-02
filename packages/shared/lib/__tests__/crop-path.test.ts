import { describe, expect, it } from "vitest";
import type { CropKeyframe } from "../crop-path";
import {
  bakePath,
  BAKE_MAX_POINTS,
  BAKE_TOLERANCE,
  clampCx,
  cropTranslateX,
  cropWidthFrac,
  cxAt,
  DEFAULT_CX,
  linearCxAt,
  moveKeyframe,
  placeAt,
  recordPass,
  removeKeyframe,
  shiftKeyframes,
  stepKeyframe,
  thinPoints,
  toSegmentKeyframes,
  type RecordSample,
} from "../crop-path";

const kf = (t: number, cx: number): CropKeyframe => ({ t, cx });

describe("cxAt", () => {
  it("falls back to the centered default without keyframes", () => {
    expect(cxAt(undefined, 3)).toBe(DEFAULT_CX);
    expect(cxAt([], 3)).toBe(0.5);
  });

  it("holds a single keyframe's cx everywhere", () => {
    const kfs = [kf(5, 0.3)];
    expect(cxAt(kfs, 0)).toBe(0.3);
    expect(cxAt(kfs, 5)).toBe(0.3);
    expect(cxAt(kfs, 100)).toBe(0.3);
  });

  it("clamps to the end values outside the keyframed range", () => {
    const kfs = [kf(10, 0.25), kf(20, 0.75)];
    expect(cxAt(kfs, 0)).toBe(0.25);
    expect(cxAt(kfs, 99)).toBe(0.75);
  });

  it("returns the exact cx at exact keyframe times", () => {
    const kfs = [kf(0, 0.25), kf(10, 0.75), kf(20, 0.5)];
    expect(cxAt(kfs, 0)).toBe(0.25);
    expect(cxAt(kfs, 10)).toBe(0.75);
    expect(cxAt(kfs, 20)).toBe(0.5);
  });

  it("eases a two-keyframe pan: at rest at both ends, halfway at the middle", () => {
    const kfs = [kf(0, 0.25), kf(10, 0.75)];
    expect(cxAt(kfs, 5)).toBeCloseTo(0.5, 12);
    // Slower than a straight line near the start (it starts at rest).
    expect(cxAt(kfs, 1)).toBeLessThan(linearCxAt(kfs, 1));
    expect(cxAt(kfs, 0.01) - 0.25).toBeLessThan(0.0001);
  });

  it("flows through middle keyframes without overshooting past any of them", () => {
    const kfs = [kf(0, 0.3), kf(2, 0.5), kf(3, 0.52), kf(6, 0.8), kf(8, 0.4)];
    for (let t = 0; t <= 8; t += 0.05) {
      const i = kfs.findIndex((k) => k.t >= t);
      const a = kfs[Math.max(0, i - 1)];
      const b = kfs[Math.max(0, i)];
      const v = cxAt(kfs, t);
      expect(v).toBeGreaterThanOrEqual(Math.min(a.cx, b.cx) - 1e-9);
      expect(v).toBeLessThanOrEqual(Math.max(a.cx, b.cx) + 1e-9);
    }
    // Rising through 2 s: not stopped there.
    expect(cxAt(kfs, 2.05)).toBeGreaterThan(cxAt(kfs, 2));
  });

  it("sorts unsorted input internally without mutating it", () => {
    const kfs = [kf(10, 0.75), kf(0, 0.25)];
    expect(cxAt(kfs, 5)).toBeCloseTo(0.5, 12);
    expect(kfs.map((k) => k.t)).toEqual([10, 0]);
  });

  it("never divides by zero on duplicate-time keyframes (the later one wins)", () => {
    const kfs = [kf(0, 0.5), kf(5, 0.25), kf(5, 0.75), kf(10, 0.5)];
    expect(cxAt(kfs, 5)).toBe(0.75);
    expect(Number.isFinite(cxAt(kfs, 7.5))).toBe(true);
    expect(cxAt([kf(5, 0.25), kf(5, 0.75)], 4)).toBe(0.75);
  });
});

describe("clampCx", () => {
  // Half-width for a 0.5625-wide window is 0.28125, so the reachable
  // center range is [0.28125, 0.71875].
  it("limits the center by half the window width", () => {
    expect(clampCx(0.1, 0.5625)).toBe(0.28125);
    expect(clampCx(0.95, 0.5625)).toBe(0.71875);
  });

  it("passes centers through while the window stays inside the frame", () => {
    expect(clampCx(0.5, 0.5625)).toBe(0.5);
    expect(clampCx(0.28125, 0.5625)).toBe(0.28125);
    expect(clampCx(0.71875, 0.5625)).toBe(0.71875);
  });

  it("pins the center at 0.5 when the window spans the full frame", () => {
    expect(clampCx(0.1, 1)).toBe(0.5);
    expect(clampCx(0.9, 1.5)).toBe(0.5);
  });
});

describe("cropTranslateX", () => {
  // A 1920x1080 frame drawn 640 px wide and 360 high; its 9:16 window is 202.5 px wide.
  const w = cropWidthFrac(1920, 1080);
  const viewport = 202.5;

  it("puts the window's centre on the viewport's centre", () => {
    expect(cropTranslateX(0.5, w, 640, viewport)).toBeCloseTo(-218.75, 6);
  });

  it("stops at the frame's edges, as the export does", () => {
    expect(cropTranslateX(0, w, 640, viewport)).toBeCloseTo(0, 6);
    expect(cropTranslateX(1, w, 640, viewport)).toBeCloseTo(viewport - 640, 6);
  });

  it("doesn't move a frame that is the viewport's own width", () => {
    expect(cropTranslateX(0.2, 1, 300, 300)).toBe(0);
  });
});

describe("cropWidthFrac", () => {
  it("computes the 9:16 window fraction of a 16:9 source's width", () => {
    // (1080 * 9/16) / 1920 = 607.5 / 1920 — the vertical window covers
    // roughly a third of a landscape source's width.
    expect(cropWidthFrac(1920, 1080)).toBe(0.31640625);
  });

  it("caps at 1 for sources already 9:16 or narrower", () => {
    expect(cropWidthFrac(1080, 1920)).toBe(1); // exactly 9:16
    expect(cropWidthFrac(500, 1080)).toBe(1); // narrower than 9:16
  });
});

describe("toSegmentKeyframes", () => {
  it("emits a single centered keyframe when the clip has none", () => {
    expect(toSegmentKeyframes(undefined, 10, 16)).toEqual([{ t: 0, cx: 0.5 }]);
    expect(toSegmentKeyframes([], 10, 16)).toEqual([{ t: 0, cx: 0.5 }]);
  });

  it("hands the export the smooth path as points in segment time, from 0 to the duration", () => {
    const kfs = [kf(12, 0.25), kf(14, 0.75)];
    const out = toSegmentKeyframes(kfs, 10, 16);
    expect(out[0]).toEqual({ t: 0, cx: 0.25 });
    expect(out.at(-1)).toEqual({ t: 6, cx: 0.75 });
    // Straight lines between the points stay on the curve.
    for (let t = 10; t <= 16; t += 0.01) expect(Math.abs(linearCxAt(out.map((k) => ({ t: k.t + 10, cx: k.cx })), t) - cxAt(kfs, t))).toBeLessThan(0.003);
    // The held parts need no points: few points in all.
    expect(out.length).toBeLessThan(24);
  });

  it("samples keyframes outside the window at its edges", () => {
    const kfs = [kf(0, 0.2), kf(20, 0.8)];
    const out = toSegmentKeyframes(kfs, 5, 15);
    expect(out[0]).toEqual({ t: 0, cx: Math.round(cxAt(kfs, 5) * 10000) / 10000 });
    expect(out.at(-1)!.t).toBe(10);
  });

  it("holds one keyframe for the whole window", () => {
    expect(toSegmentKeyframes([kf(10, 0.25), kf(10.0005, 0.75)], 10, 16)).toEqual([{ t: 0, cx: 0.75 }, { t: 6, cx: 0.75 }]);
  });

  it("collapses a zero-duration window to a single entry", () => {
    expect(toSegmentKeyframes([kf(5, 0.25)], 10, 10)).toEqual([{ t: 0, cx: 0.25 }]);
  });
});

describe("shiftKeyframes", () => {
  it("moves every keyframe with the clip's cut and keeps the pan", () => {
    const kfs: CropKeyframe[] = [{ t: 754.2, cx: 0.3 }, { t: 757.75, cx: 0.62 }];
    expect(shiftKeyframes(kfs, -661.05)).toEqual([{ t: 93.15, cx: 0.3 }, { t: 96.7, cx: 0.62 }]);
  });
});


describe("bakePath and thinPoints", () => {
  it("keeps a straight run to its two ends and a curve within the tolerance", () => {
    expect(thinPoints([kf(0, 0.2), kf(1, 0.3), kf(2, 0.4)], 0.001)).toEqual([kf(0, 0.2), kf(2, 0.4)]);
    const kfs = [kf(0, 0.3), kf(3, 0.7), kf(5, 0.4)];
    const baked = bakePath(kfs, 0, 5);
    for (let t = 0; t <= 5; t += 0.01) expect(Math.abs(linearCxAt(baked, t) - cxAt(kfs, t))).toBeLessThan(BAKE_TOLERANCE + 0.001);
  });
});

describe("a long busy path for the export", () => {
  it("stays within the points ffmpeg can nest", () => {
    // A minute of wobbling recorded by hand.
    const kfs = Array.from({ length: 400 }, (_, i) => kf(i * 0.15, 0.5 + 0.25 * Math.sin(i * 0.4)));
    const out = toSegmentKeyframes(kfs, 0, 60);
    expect(out.length).toBeLessThanOrEqual(BAKE_MAX_POINTS);
    expect(out[0].t).toBe(0);
    expect(out.at(-1)!.t).toBe(60);
  });
});

describe("editing the path", () => {
  const clip = { start: 10, end: 18 };

  it("places the window at the playhead, on the clip's edge when it's near it", () => {
    expect(placeAt([], 10.2, 0.3, clip)).toEqual({ keyframes: [kf(10, 0.3)], t: 10 });
    expect(placeAt([], 17.8, 0.3, clip).t).toBe(18);
    expect(placeAt([], 14, 0.3, clip).t).toBe(14);
    // Near a keyframe: that keyframe changes.
    expect(placeAt([kf(14, 0.6)], 14.1, 0.3, clip).keyframes).toEqual([kf(14.1, 0.3)]);
  });

  it("moves a keyframe in time inside the clip, never onto another", () => {
    const kfs = [kf(11, 0.3), kf(15, 0.6)];
    expect(moveKeyframe(kfs, 15, 16)).toEqual([kf(11, 0.3), kf(16, 0.6)]);
    expect(moveKeyframe(kfs, 15, 30, clip)).toEqual([kf(11, 0.3), kf(18, 0.6)]);
    expect(moveKeyframe(kfs, 15, 11.01)).toBe(kfs);
  });

  it("removes and steps between keyframes", () => {
    const kfs = [kf(11, 0.3), kf(13, 0.5), kf(15, 0.6)];
    expect(removeKeyframe(kfs, 13)).toEqual([kf(11, 0.3), kf(15, 0.6)]);
    expect(stepKeyframe(kfs, 13, 1)).toEqual(kf(15, 0.6));
    expect(stepKeyframe(kfs, 13, -1)).toEqual(kf(11, 0.3));
    expect(stepKeyframe(kfs, 15, 1)).toBeNull();
  });
});

describe("recordPass", () => {
  const clip = { start: 10, end: 20 };
  const pass = (from: number, to: number, held: (t: number) => boolean, cx: (t: number) => number): RecordSample[] => {
    const out: RecordSample[] = [];
    for (let t = from; t <= to + 1e-9; t += 1 / 60) out.push({ t: Math.round(t * 1000) / 1000, cx: cx(t), held: held(t) });
    return out;
  };

  it("writes the whole held pass as a few smooth points", () => {
    const out = recordPass([], pass(10, 20, () => true, (t) => 0.3 + 0.04 * (t - 10)), clip);
    expect(out.length).toBeGreaterThan(1);
    expect(out.length).toBeLessThan(20);
    expect(cxAt(out, 15)).toBeCloseTo(0.5, 1);
  });

  it("touch: only where the button was held is rewritten; the rest is as it was", () => {
    const old = [kf(10, 0.3), kf(12, 0.35), kf(18, 0.6), kf(20, 0.6)];
    const out = recordPass(old, pass(10, 20, (t) => t >= 14 && t <= 16, () => 0.7), clip);
    // Untouched outside the held stretch (and its 0.15 s joins).
    for (const k of old.filter((k) => k.t < 13.8 || k.t > 16.2)) expect(out).toContainEqual(k);
    expect(cxAt(out, 15)).toBeCloseTo(0.7, 2);
    // Two held stretches in one pass.
    const two = recordPass(old, pass(10, 20, (t) => (t > 11 && t < 12) || (t > 17 && t < 18), () => 0.8), clip);
    expect(cxAt(two, 11.5)).toBeCloseTo(0.8, 2);
    expect(cxAt(two, 17.5)).toBeCloseTo(0.8, 2);
    expect(two).toContainEqual(kf(20, 0.6));
  });

  it("keeps a jumpy hand to a few points, none closer than the minimum gap", () => {
    // A hand that jumps (as a quick drag does): steps every few frames.
    const out = recordPass([], pass(12, 14, () => true, (t) => 0.3 + 0.1 * Math.floor((t - 12) * 4) + (Math.random() - 0.5) * 0.01), clip);
    for (let i = 1; i < out.length; i++) expect(out[i].t - out[i - 1].t).toBeGreaterThanOrEqual(0.12 - 1e-9);
    expect(out.length).toBeLessThanOrEqual(17);
  });

  it("latch: where the window is let go it stays, until a point set before (then it eases there)", () => {
    // Dragged from 0.5 to 0.8 between 12 and 14, let go: nothing set later, so 0.8 to the end.
    const out = recordPass([kf(10, 0.5)], pass(10, 20, (t) => t >= 12 && t <= 14, (t) => 0.5 + 0.15 * (t - 12)), clip);
    expect(cxAt(out, 14)).toBeCloseTo(0.8, 2);
    expect(cxAt(out, 16)).toBeCloseTo(0.8, 2);
    expect(cxAt(out, 20)).toBeCloseTo(0.8, 2);
    // A point set before at 18 is kept: from the drop it eases there, never past either.
    const later = recordPass([kf(10, 0.5), kf(18, 0.3)], pass(10, 20, (t) => t >= 12 && t <= 14, () => 0.8), clip);
    expect(cxAt(later, 14.05)).toBeCloseTo(0.8, 2);
    expect(later).toContainEqual(kf(18, 0.3));
    for (let t = 14; t <= 18; t += 0.25) expect(cxAt(later, t)).toBeLessThanOrEqual(0.8 + 1e-6);
  });

  it("does nothing when nothing was held", () => {
    const old = [kf(10, 0.3), kf(20, 0.6)];
    expect(recordPass(old, pass(10, 20, () => false, () => 0.9), clip)).toEqual(old);
  });
});
