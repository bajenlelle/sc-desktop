import { describe, expect, it } from "vitest";
import { addClip, createProject, customClip, duplicateEffect, removeEffect, setSlows, setZoom, shiftClip, upsertDrawing, type HighlightClipItem } from "../highlight-project";
import { ease, fitZoom, heldZooms, newZoom, segmentZooms, zoomAmount, zoomAt, zoomOffset, ZOOM_EASE, type ZoomSection } from "../highlight-zoom";

const Z = (over: Partial<ZoomSection> = {}): ZoomSection => ({ id: "z", from: 10, to: 12, scale: 1.5, x: 0.7, y: 0.4, ...over });

describe("a zoom's in and out", () => {
  it("stays in to the cut when it runs to the clip's end, and starts in from the clip's first frame", () => {
    // Clip 8–12: a zoom dragged to its end holds there instead of easing out in the last moment.
    const [end] = heldZooms([Z({ from: 10, to: 12 })], 8, 12);
    expect(end.holdOut).toBe(true);
    expect(end.holdIn).toBeUndefined();
    expect(zoomAt([end], 10).z).toBe(1);
    expect(zoomAt([end], 11.99).z).toBe(1.5);
    expect(zoomAt([end], 12).z).toBe(1.5);
    // Not quite at the end (more than a frame short): it still eases out.
    expect(heldZooms([Z({ from: 10, to: 11.9 })], 8, 12)[0].holdOut).toBeUndefined();
    // Over the whole clip: in for all of it.
    const [whole] = heldZooms([Z({ from: 8, to: 12 })], 8, 12);
    expect([8, 10, 12].map((t) => zoomAt([whole], t).z)).toEqual([1.5, 1.5, 1.5]);
    // From the first frame only: in at once, eases out at its end.
    const [start] = heldZooms([Z({ from: 8, to: 10 })], 8, 12);
    expect(zoomAt([start], 8).z).toBe(1.5);
    expect(zoomAt([start], 10).z).toBe(1);
    // The export gets the same, and nothing new for a zoom that touches no edge.
    expect(segmentZooms([Z({ from: 10, to: 12 })], 8, 12)).toEqual([{ from: 2, to: 4, scale: 1.5, x: 0.7, y: 0.4, holdOut: true }]);
    expect(segmentZooms([Z({ from: 9, to: 11 })], 8, 12)).toEqual([{ from: 1, to: 3, scale: 1.5, x: 0.7, y: 0.4 }]);
    // A zoom held at one end eases over its whole length at the other when it's short.
    const short = { ...Z({ from: 11.6, to: 12 }), holdOut: true };
    expect(zoomAmount(short, 11.6 + 0.2)).toBeLessThan(1);
    expect(zoomAmount(short, 11.6 + 0.35)).toBe(1);
  });


  it("eases from 1× to its scale and back, with no speed at the ends and never past its scale", () => {
    const z = Z();
    expect(zoomAt([z], 9.99).z).toBe(1);
    expect(zoomAt([z], 10).z).toBe(1);
    expect(zoomAt([z], 10 + ZOOM_EASE).z).toBeCloseTo(1.5, 6);
    expect(zoomAt([z], 11).z).toBe(1.5);
    expect(zoomAt([z], 12).z).toBe(1);
    expect(ease(0.001)).toBeLessThan(0.0001);
    for (let t = 9.5; t <= 12.5; t += 0.01) {
      const { z: v } = zoomAt([z], t);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(1.5 + 1e-9);
    }
    // A short zoom goes in and out over half its length each.
    expect(zoomAmount({ from: 0, to: 0.4 }, 0.2)).toBe(1);
  });

  it("brings the point to the middle as far as the picture allows", () => {
    expect(zoomOffset(1, 0.9, 0.1)).toEqual({ ox: 0, oy: 0 });
    expect(zoomOffset(2, 0.5, 0.5)).toEqual({ ox: 0.5, oy: 0.5 });
    expect(zoomOffset(2, 1, 0)).toEqual({ ox: 1, oy: 0 });
    expect(zoomOffset(1.5, 0.6, 0.6).ox).toBeCloseTo(0.4, 6);
  });
});

describe("placing zooms", () => {
  const clip = { start: 10, end: 20 };
  it("puts a new zoom at the playhead, inside the clip and off the others", () => {
    expect(newZoom([], 15, clip, "a")).toMatchObject({ from: 14.8, to: 16.3, scale: 1.5, x: 0.5, y: 0.5 });
    expect(newZoom([], 19.9, clip, "a")).toMatchObject({ from: 18.5, to: 20 });
    expect(newZoom([Z({ from: 14, to: 16 })], 15, clip, "a")).toBeNull();
    expect(newZoom([Z({ from: 16.5, to: 18 })], 16, clip, "a")).toMatchObject({ to: 16.5 });
  });

  it("keeps a changed zoom in its room and its point in the picture", () => {
    const others = [Z({ id: "o", from: 15, to: 17 })];
    expect(fitZoom(others, Z({ id: "a", from: 13, to: 16, x: 1.4 }), clip)).toMatchObject({ from: 12, to: 15, x: 1 });
    expect(fitZoom([], Z({ id: "a", from: 19, to: 22 }), clip)).toMatchObject({ from: 17, to: 20 });
  });

  it("sends a segment its zooms in seconds from its start", () => {
    expect(segmentZooms([Z({ from: 11, to: 13 }), Z({ from: 30, to: 31 })], 10, 14)).toEqual([{ from: 1, to: 3, scale: 1.5, x: 0.7, y: 0.4 }]);
    expect(segmentZooms(undefined, 0, 5)).toEqual([]);
  });
});

describe("zooms on a clip", () => {
  const base = () =>
    addClip(
      createProject({ preset: "single_play", subject: { kind: "player", personKey: "1", name: "P", number: "7", teamName: "H" }, games: [], framing: false, newId: () => "x" }),
      customClip("m1", 10, 20, null, "c1"),
    );
  it("puts a zoom in, keeps it in the clip, takes it out, and moves it with the clip", () => {
    let doc = setZoom(base(), "c1", "z1", Z({ from: 18, to: 25 }));
    const clip = () => doc.items.find((i) => i.id === "c1") as HighlightClipItem;
    expect(clip().zooms).toEqual([{ id: "z1", from: 13, to: 20, scale: 1.5, x: 0.7, y: 0.4 }]);
    expect(shiftClip(clip(), 2).zooms?.[0]).toMatchObject({ from: 15, to: 22 });
    doc = setZoom(doc, "c1", "z1", null);
    expect(clip()).not.toHaveProperty("zooms");
    expect(setZoom(doc, "c1", "z1", null)).toBe(doc);
  });
});

describe("effects on their own", () => {
  const base = () =>
    addClip(
      createProject({ preset: "single_play", subject: { kind: "player", personKey: "1", name: "P", number: "7", teamName: "H" }, games: [], framing: false, newId: () => "x" }),
      customClip("m1", 10, 20, null, "c1"),
    );
  const clipOf = (d: ReturnType<typeof base>) => d.items.find((i) => i.id === "c1") as HighlightClipItem;
  it("copies a zoom right after it, or before when there's no room after", () => {
    let doc = setZoom(base(), "c1", "z1", Z({ id: "z1", from: 12, to: 14 }));
    doc = duplicateEffect(doc, "c1", "zoom", "z1", "z2");
    expect(clipOf(doc).zooms?.map((z) => [z.id, z.from, z.to])).toEqual([["z1", 12, 14], ["z2", 14.1, 16.1]]);
    doc = setZoom(base(), "c1", "z1", Z({ id: "z1", from: 18, to: 20 }));
    doc = duplicateEffect(doc, "c1", "zoom", "z1", "z2");
    expect(clipOf(doc).zooms?.find((z) => z.id === "z2")).toMatchObject({ from: 15.9, to: 17.9 });
  });
  it("copies slow motion and a held frame, and takes one effect out without touching the clip", () => {
    let doc = setSlows(base(), "c1", [{ id: "s1", t: 11, length: 2, rate: 0.5 }]);
    doc = duplicateEffect(doc, "c1", "slow", "s1", "s2");
    expect(clipOf(doc).slows?.map((x) => [x.id, x.t, x.length])).toEqual([["s1", 11, 2], ["s2", 13.1, 2]]);
    doc = upsertDrawing(doc, "c1", { id: "d1", t: 15, hold: 2, shapes: [] });
    doc = duplicateEffect(doc, "c1", "freeze", "d1", "d2");
    expect(clipOf(doc).drawings?.map((x) => [x.id, x.t])).toEqual([["d1", 15], ["d2", 15.5]]);
    doc = removeEffect(doc, "c1", "slow", "s1");
    expect(clipOf(doc).slows?.map((x) => x.id)).toEqual(["s2"]);
    expect(clipOf(doc).in).toBe(10);
  });
});
