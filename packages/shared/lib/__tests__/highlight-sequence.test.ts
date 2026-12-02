import { describe, expect, it } from "vitest";
import { segmentTimeline } from "../clip-timeline";
import { buildSequence, isSeamless, locate, nextPlaySpan, seqTimeOf, type SequenceClip, type SequenceItem } from "../highlight-sequence";

const clip = (id: string, file: string, a: number, b: number, extra: Partial<SequenceClip> = {}): SequenceClip => ({ kind: "clip", id, file, in: a, out: b, ...extra });
const card = (id: string, seconds: number): SequenceItem => ({ kind: "card", id, seconds });

describe("buildSequence", () => {
  it("lays clips and cards end to end", () => {
    const seq = buildSequence([clip("a", "g1", 100, 104), card("c", 2), clip("b", "g2", 50, 53.5)]);
    expect(seq.duration).toBe(9.5);
    expect(seq.spans.map((s) => [s.kind, s.itemId, s.seqStart, s.seqEnd])).toEqual([
      ["play", "a", 0, 4],
      ["card", "c", 4, 6],
      ["play", "b", 6, 9.5],
    ]);
    expect(seq.itemRange.get("b")).toEqual([6, 9.5]);
  });

  it("leaves out items with no length", () => {
    const seq = buildSequence([clip("a", "g1", 10, 10), card("c", 0), clip("b", "g1", 20, 22)]);
    expect(seq.spans.map((s) => s.itemId)).toEqual(["b"]);
    expect(seq.itemRange.has("a")).toBe(false);
  });

  it("stretches a slow section and holds a drawing's frame", () => {
    const seq = buildSequence([
      clip("a", "g1", 100, 108, {
        slows: [{ t: 102, length: 2, rate: 0.5 }],
        drawings: [{ id: "d", t: 106, hold: 3 }],
      }),
    ]);
    expect(seq.spans.map((s) => (s.kind === "play" ? ["play", s.srcFrom, s.srcTo, s.rate, s.seqStart, s.seqEnd] : [s.kind, s.seqStart, s.seqEnd]))).toEqual([
      ["play", 100, 102, 1, 0, 2],
      ["play", 102, 104, 0.5, 2, 6],
      ["play", 104, 106, 1, 6, 8],
      ["hold", 8, 11],
      ["play", 106, 108, 1, 11, 13],
    ]);
    const hold = seq.spans[3];
    expect(hold.kind === "hold" && [hold.srcAt, hold.drawingId]).toEqual([106, "d"]);
  });

  it("is as long as the export's cut of the same clips", () => {
    const items: SequenceClip[] = [
      clip("a", "g1", 100, 108.4, { slows: [{ t: 101.3, length: 2.5, rate: 0.25 }], drawings: [{ id: "d", t: 105.2, hold: 2 }] }),
      clip("b", "g1", 300, 306.7, { slows: [{ t: 303, length: 6, rate: 0.5 }] }),
      clip("c", "g2", 12.25, 19),
    ];
    const exported = items.reduce((sum, c) => sum + segmentTimeline(c.drawings ?? [], c.slows ?? [], c.in, c.out).duration, 0);
    expect(buildSequence(items).duration).toBeCloseTo(exported, 3);
  });
});

describe("locate and seqTimeOf", () => {
  const seq = buildSequence([
    clip("a", "g1", 100, 104, { slows: [{ t: 102, length: 2, rate: 0.5 }] }),
    card("c", 2),
    clip("b", "g2", 50, 53),
  ]);

  it("finds the source second at a second of the whole", () => {
    expect(locate(seq, 1)).toMatchObject({ index: 0, source: 101 });
    expect(locate(seq, 4)).toMatchObject({ index: 1, source: 103 });
    expect(locate(seq, 7)).toMatchObject({ index: 2, source: null });
    expect(locate(seq, 9)).toMatchObject({ index: 3, source: 51 });
  });

  it("stays on the ends outside the whole", () => {
    expect(locate(seq, -5)).toMatchObject({ index: 0, source: 100 });
    expect(locate(seq, 99)).toMatchObject({ index: 3, source: 53 });
    expect(locate(buildSequence([]), 0)).toBeNull();
  });

  it("goes back from a clip's source second to the whole", () => {
    expect(seqTimeOf(seq, "a", 101)).toBe(1);
    expect(seqTimeOf(seq, "a", 103)).toBe(4);
    expect(seqTimeOf(seq, "b", 51.5)).toBe(9.5);
    expect(seqTimeOf(seq, "b", 10)).toBe(8);
    expect(seqTimeOf(seq, "b", 999)).toBe(11);
    expect(seqTimeOf(seq, "c", 0)).toBe(6);
    expect(seqTimeOf(seq, "nope", 0)).toBeNull();
  });

  it("round-trips every play span", () => {
    for (const s of seq.spans) {
      if (s.kind !== "play") continue;
      const mid = (s.seqStart + s.seqEnd) / 2;
      const at = locate(seq, mid)!;
      expect(seqTimeOf(seq, s.itemId, at.source!)).toBeCloseTo(mid, 3);
    }
  });
});

describe("seams", () => {
  it("plays through the two halves of a split clip", () => {
    const seq = buildSequence([clip("a", "g1", 100, 103), clip("b", "g1", 103, 106), clip("c", "g1", 110, 112), clip("d", "g2", 112, 114)]);
    const [a, b, c, d] = seq.spans;
    expect(isSeamless(a, b)).toBe(true);
    expect(isSeamless(b, c)).toBe(false);
    expect(isSeamless(c, d)).toBe(false);
    expect(isSeamless(undefined, a)).toBe(false);
  });

  it("plays through a change of rate inside a clip, but not past a held frame", () => {
    const seq = buildSequence([clip("a", "g1", 100, 106, { slows: [{ t: 102, length: 2, rate: 0.5 }], drawings: [{ id: "d", t: 105, hold: 1 }] })]);
    expect(seq.spans.map((s) => s.kind)).toEqual(["play", "play", "play", "hold", "play"]);
    expect(isSeamless(seq.spans[0], seq.spans[1])).toBe(true);
    expect(isSeamless(seq.spans[1], seq.spans[2])).toBe(true);
    expect(isSeamless(seq.spans[3], seq.spans[4])).toBe(false);
  });

  it("names the video to get ready during a card", () => {
    const seq = buildSequence([clip("a", "g1", 100, 103), card("c", 2), card("e", 1), clip("b", "g2", 5, 8)]);
    expect(nextPlaySpan(seq, 1)).toMatchObject({ index: 3, span: { file: "g2", srcFrom: 5 } });
    expect(nextPlaySpan(seq, 3)).toBeNull();
  });
});
