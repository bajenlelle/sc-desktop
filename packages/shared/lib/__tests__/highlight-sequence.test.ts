import { describe, expect, it } from "vitest";
import { EASE_SECONDS, segmentTimeline } from "../clip-timeline";
import { EASE_STEPS, buildSequence, isSeamless, locate, nextPlaySpan, seqTimeOf, type PlaySpan, type SequenceClip, type SequenceItem } from "../highlight-sequence";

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

  it("stretches a slow section that fills its clip and holds a drawing's frame", () => {
    const seq = buildSequence([
      clip("a", "g1", 100, 102, { slows: [{ t: 100, length: 2, rate: 0.5 }] }),
      clip("b", "g1", 200, 204, { drawings: [{ id: "d", t: 202, hold: 3 }] }),
    ]);
    expect(seq.spans.map((s) => (s.kind === "play" ? ["play", s.srcFrom, s.srcTo, s.rate, s.seqStart, s.seqEnd] : [s.kind, s.seqStart, s.seqEnd]))).toEqual([
      ["play", 100, 102, 0.5, 0, 4],
      ["play", 200, 202, 1, 4, 6],
      ["hold", 6, 9],
      ["play", 202, 204, 1, 9, 11],
    ]);
    const hold = seq.spans[2];
    expect(hold.kind === "hold" && [hold.srcAt, hold.drawingId]).toEqual([202, "d"]);
  });

  it("eases into and out of a slow section inside a clip, in steps that meet the export's glide", () => {
    const seq = buildSequence([clip("a", "g1", 100, 108, { slows: [{ t: 102, length: 3, rate: 0.5 }] })]);
    const plays = seq.spans as PlaySpan[];
    expect(plays.length).toBe(1 + EASE_STEPS + 1 + EASE_STEPS + 1);
    const easeIn = plays.slice(1, 1 + EASE_STEPS);
    const easeOut = plays.slice(2 + EASE_STEPS, 2 + 2 * EASE_STEPS);
    // Slower step by step on the way in, faster on the way out, all between the two speeds.
    expect(easeIn.map((s) => s.rate)).toEqual([...easeIn.map((s) => s.rate)].sort((x, y) => y - x));
    expect(easeOut.map((s) => s.rate)).toEqual([...easeOut.map((s) => s.rate)].sort((x, y) => x - y));
    for (const s of [...easeIn, ...easeOut]) expect(s.rate > 0.5 && s.rate < 1).toBe(true);
    expect(easeIn[EASE_STEPS - 1].seqEnd - easeIn[0].seqStart).toBeCloseTo(EASE_SECONDS, 2);
    expect(plays[1 + EASE_STEPS]).toMatchObject({ rate: 0.5 });
    // One run of source time, every step seamless, and as long as the export.
    for (let i = 1; i < plays.length; i++) {
      expect(plays[i].srcFrom).toBeCloseTo(plays[i - 1].srcTo, 3);
      expect(isSeamless(plays[i - 1], plays[i])).toBe(true);
    }
    expect(seq.duration).toBeCloseTo(segmentTimeline([], [{ t: 102, length: 3, rate: 0.5 }], 100, 108, { ease: true }).duration, 3);
    expect(plays.every((s) => s.level === undefined)).toBe(true);
  });

  it("steps the sound of a muted slow section down over its ease in and back up over its ease out", () => {
    const seq = buildSequence([clip("a", "g1", 100, 108, { slows: [{ t: 102, length: 3, rate: 0.25, muted: true }] })]);
    const levels = (seq.spans as PlaySpan[]).map((s) => s.level ?? 1);
    expect(levels).toEqual([1, 0.75, 0.5, 0.25, 0, 0, 0.25, 0.5, 0.75, 1, 1]);
  });

  it("is as long as the export's cut of the same clips", () => {
    const items: SequenceClip[] = [
      clip("a", "g1", 100, 108.4, { slows: [{ t: 101.3, length: 2.5, rate: 0.25 }], drawings: [{ id: "d", t: 105.2, hold: 2 }] }),
      clip("b", "g1", 300, 306.7, { slows: [{ t: 303, length: 6, rate: 0.5 }] }),
      clip("c", "g2", 12.25, 19),
    ];
    const exported = items.reduce((sum, c) => sum + segmentTimeline(c.drawings ?? [], c.slows ?? [], c.in, c.out, { ease: true }).duration, 0);
    expect(buildSequence(items).duration).toBeCloseTo(exported, 3);
  });
});

describe("locate and seqTimeOf", () => {
  const seq = buildSequence([
    clip("a", "g1", 100, 104, { slows: [{ t: 100, length: 4, rate: 0.5 }] }),
    card("c", 2),
    clip("b", "g2", 50, 53),
  ]);

  it("finds the source second at a second of the whole", () => {
    expect(locate(seq, 1)).toMatchObject({ index: 0, source: 100.5 });
    expect(locate(seq, 4)).toMatchObject({ index: 0, source: 102 });
    expect(locate(seq, 9)).toMatchObject({ index: 1, source: null });
    expect(locate(seq, 11)).toMatchObject({ index: 2, source: 51 });
  });

  it("stays on the ends outside the whole", () => {
    expect(locate(seq, -5)).toMatchObject({ index: 0, source: 100 });
    expect(locate(seq, 99)).toMatchObject({ index: 2, source: 53 });
    expect(locate(buildSequence([]), 0)).toBeNull();
  });

  it("goes back from a clip's source second to the whole", () => {
    expect(seqTimeOf(seq, "a", 101)).toBe(2);
    expect(seqTimeOf(seq, "a", 103)).toBe(6);
    expect(seqTimeOf(seq, "b", 51.5)).toBe(11.5);
    expect(seqTimeOf(seq, "b", 10)).toBe(10);
    expect(seqTimeOf(seq, "b", 999)).toBe(13);
    expect(seqTimeOf(seq, "c", 0)).toBe(8);
    expect(seqTimeOf(seq, "nope", 0)).toBeNull();
  });

  it("round-trips every play span, eases included", () => {
    const eased = buildSequence([clip("a", "g1", 100, 106, { slows: [{ t: 101, length: 3, rate: 0.25 }] }), card("c", 1)]);
    for (const s of eased.spans) {
      if (s.kind !== "play") continue;
      const mid = (s.seqStart + s.seqEnd) / 2;
      const at = locate(eased, mid)!;
      expect(seqTimeOf(eased, s.itemId, at.source!)).toBeCloseTo(mid, 2);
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
    const kinds = seq.spans.map((s) => s.kind);
    const hold = kinds.indexOf("hold");
    expect(kinds.slice(hold)).toEqual(["hold", "play"]);
    for (let i = 1; i < hold; i++) expect(isSeamless(seq.spans[i - 1], seq.spans[i])).toBe(true);
    expect(isSeamless(seq.spans[hold], seq.spans[hold + 1])).toBe(false);
  });

  it("names the video to get ready during a card", () => {
    const seq = buildSequence([clip("a", "g1", 100, 103), card("c", 2), card("e", 1), clip("b", "g2", 5, 8)]);
    expect(nextPlaySpan(seq, 1)).toMatchObject({ index: 3, span: { file: "g2", srcFrom: 5 } });
    expect(nextPlaySpan(seq, 3)).toBeNull();
  });
});
