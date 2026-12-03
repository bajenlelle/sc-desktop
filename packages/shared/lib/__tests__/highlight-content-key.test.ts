import { describe, expect, it } from "vitest";
import {
  highlightContentKey,
  type HighlightContentSegment,
} from "../highlight-shares-db";
import type { StatsCardSpec } from "../stats-card";

function clip(
  eventId: number,
  extra?: Partial<Extract<HighlightContentSegment, { kind: "clip" }>>,
): HighlightContentSegment {
  return { kind: "clip", matchId: "m1", event: { eventId }, ...extra };
}

const BASE: HighlightContentSegment[] = [
  clip(1),
  { kind: "text", text: "Halftime", durationSeconds: 4 },
  clip(2, { preRollOffset: 2 }),
];

describe("highlightContentKey", () => {
  it("is deterministic for identical input", () => {
    expect(highlightContentKey(BASE, 10, 3, "16:9")).toBe(
      highlightContentKey(BASE, 10, 3, "16:9"),
    );
  });

  it("tells an end card without the watermark from one with it", () => {
    const card = { kind: "image" as const, pngBase64: "AAAA", durationSeconds: 2 };
    expect(highlightContentKey([clip(1), { ...card, unmarked: true }], 0, 0, "9:16")).not.toBe(highlightContentKey([clip(1), card], 0, 0, "9:16"));
  });

  it("changes when clip order changes", () => {
    const reordered = [BASE[2], BASE[1], BASE[0]];
    expect(highlightContentKey(reordered, 10, 3, "16:9")).not.toBe(
      highlightContentKey(BASE, 10, 3, "16:9"),
    );
  });

  it("changes when a roll offset changes", () => {
    const edited = [clip(1, { postRollOffset: 1 }), BASE[1], BASE[2]];
    expect(highlightContentKey(edited, 10, 3, "16:9")).not.toBe(
      highlightContentKey(BASE, 10, 3, "16:9"),
    );
  });

  it("changes when global rolls change", () => {
    expect(highlightContentKey(BASE, 8, 3, "16:9")).not.toBe(
      highlightContentKey(BASE, 10, 3, "16:9"),
    );
  });

  it("changes when text card content changes", () => {
    const edited = [BASE[0], { kind: "text" as const, text: "Fulltime", durationSeconds: 4 }, BASE[2]];
    expect(highlightContentKey(edited, 10, 3, "16:9")).not.toBe(
      highlightContentKey(BASE, 10, 3, "16:9"),
    );
  });

  it("crop-pan edits change the 9:16 key but NOT the 16:9 key", () => {
    const panned = [
      clip(1, { cropKeyframes: [{ t: 100, cx: 0.3 }] }),
      BASE[1],
      BASE[2],
    ];
    // Pans don't shape a widescreen render — its link must survive pan edits.
    expect(highlightContentKey(panned, 10, 3, "16:9")).toBe(
      highlightContentKey(BASE, 10, 3, "16:9"),
    );
    expect(highlightContentKey(panned, 10, 3, "9:16")).not.toBe(
      highlightContentKey(BASE, 10, 3, "9:16"),
    );
    const movedPan = [
      clip(1, { cropKeyframes: [{ t: 100, cx: 0.7 }] }),
      BASE[1],
      BASE[2],
    ];
    expect(highlightContentKey(movedPan, 10, 3, "9:16")).not.toBe(
      highlightContentKey(panned, 10, 3, "9:16"),
    );
  });

  it("changes when a sync-point change moves a clip's computed video time", () => {
    // A re-synced game re-cuts every clip — reusing the old render would
    // serve the old cut. This was the v1→v2 gap.
    const synced = (syncVideoTime: number): HighlightContentSegment[] => [
      clip(1, {
        event: { eventId: 1, realWorldTime: "2026-09-14T18:00:30.000Z" },
        syncPoint: { syncVideoTime, syncRealWorldTime: "2026-09-14T18:00:00.000Z" },
      }),
      BASE[1],
      BASE[2],
    ];
    expect(highlightContentKey(synced(35), 10, 3, "16:9")).not.toBe(
      highlightContentKey(synced(38), 10, 3, "16:9"),
    );
    // …and is stable when the sync is unchanged.
    expect(highlightContentKey(synced(35), 10, 3, "16:9")).toBe(
      highlightContentKey(synced(35), 10, 3, "16:9"),
    );
  });

  it("treats a missing sync point as unknown, distinct from any real time", () => {
    const withSync: HighlightContentSegment[] = [
      clip(1, {
        event: { eventId: 1, realWorldTime: "2026-09-14T18:00:30.000Z" },
        syncPoint: { syncVideoTime: 35, syncRealWorldTime: "2026-09-14T18:00:00.000Z" },
      }),
    ];
    expect(highlightContentKey([clip(1)], 10, 3, "16:9")).not.toBe(
      highlightContentKey(withSync, 10, 3, "16:9"),
    );
  });
});

describe("highlightContentKey with stats cards", () => {
  const spec: StatsCardSpec = {
    type: "stats",
    v: 1,
    source: "genius_hosted",
    scope: "game",
    player: { id: "42", name: "Alva Berg", number: "7", teamId: "1", teamName: "Bajen" },
    game: { matchId: "m1", sourceGameId: "9", competitionId: 1, opponent: "AIK", date: "2026-10-12", home: true, us: 84, them: 79 },
    line: { min: 1800, pts: 24, fgm: 9, fga: 14, tpm: 3, tpa: 5, ftm: 3, fta: 4, oreb: 3, dreb: 7, ast: 5, stl: 1, blk: 0, tov: 2, pf: 3, pm: 12 },
    columns: ["pts", "reb", "ast"],
    heading: null,
    details: null,
    asOf: "2026-10-17T10:00:00Z",
  };
  const withCard = (card: StatsCardSpec): HighlightContentSegment[] => [
    clip(1),
    { kind: "text", text: "fallback", durationSeconds: 5, card },
  ];
  const key = (card: StatsCardSpec) => highlightContentKey(withCard(card), 10, 3, "16:9");

  it("changes when what the card draws changes", () => {
    expect(key({ ...spec, columns: ["pts", "reb"] })).not.toBe(key(spec));
    expect(key({ ...spec, heading: "AB" })).not.toBe(key(spec));
  });

  it("stays put when the numbers are read again unchanged", () => {
    expect(key({ ...spec, asOf: "2026-10-18T09:00:00Z" })).toBe(key(spec));
  });

  it("differs from a plain text card with the same text", () => {
    const plain: HighlightContentSegment[] = [clip(1), { kind: "text", text: "fallback", durationSeconds: 5 }];
    expect(highlightContentKey(plain, 10, 3, "16:9")).not.toBe(key(spec));
  });
});

describe("highlightContentKey and the clip note", () => {
  it("changes when a clip's note changes, in both aspects", () => {
    const noted = [clip(1, { note: "Watch the help side" }), BASE[1], BASE[2]];
    const edited = [clip(1, { note: "Watch the weak side" }), BASE[1], BASE[2]];
    for (const aspect of ["16:9", "9:16"] as const) {
      expect(highlightContentKey(noted, 10, 3, aspect)).not.toBe(highlightContentKey(BASE, 10, 3, aspect));
      expect(highlightContentKey(edited, 10, 3, aspect)).not.toBe(highlightContentKey(noted, 10, 3, aspect));
    }
  });

  it("treats a blank note as no note", () => {
    expect(highlightContentKey([clip(1, { note: "  " }), BASE[1], BASE[2]], 10, 3, "16:9")).toBe(
      highlightContentKey(BASE, 10, 3, "16:9"),
    );
  });
});

describe("highlightContentKey and a clip's drawings and slow motion", () => {
  // The clip's video time is 130 s; with 10 s before and 3 s after it covers 120–133.
  const synced = (extra: Partial<Extract<HighlightContentSegment, { kind: "clip" }>> = {}): HighlightContentSegment[] => [
    clip(1, {
      event: { eventId: 1, realWorldTime: "2026-09-14T18:00:30.000Z" },
      syncPoint: { syncVideoTime: 100, syncRealWorldTime: "2026-09-14T18:00:00.000Z" },
      ...extra,
    }),
    BASE[1],
  ];
  const spot = { kind: "spotlight" as const, id: "s", at: { x: 0.4, y: 0.5 }, r: 0.1 };
  const drawing = { id: "d", t: 125, hold: 4, shapes: [spot] };
  const key = (segs: HighlightContentSegment[], aspect: "16:9" | "9:16" = "16:9") => highlightContentKey(segs, 10, 3, aspect);

  it("changes when a drawing inside the clip changes, in both aspects", () => {
    for (const aspect of ["16:9", "9:16"] as const) {
      const drawn = key(synced({ drawings: [drawing] }), aspect);
      expect(drawn).not.toBe(key(synced(), aspect));
      expect(key(synced({ drawings: [{ ...drawing, shapes: [{ ...spot, at: { x: 0.45, y: 0.5 } }] }] }), aspect)).not.toBe(drawn);
      expect(key(synced({ drawings: [{ ...drawing, hold: 6 }] }), aspect)).not.toBe(drawn);
    }
    // jsonb hands the fields back in its own order: the same drawing keeps its key.
    const reordered = { shapes: [{ r: 0.1, at: { y: 0.5, x: 0.4 }, id: "s", kind: "spotlight" as const }], hold: 4, t: 125, id: "d" };
    expect(key(synced({ drawings: [reordered] }))).toBe(key(synced({ drawings: [drawing] })));
  });

  it("changes when a slow-motion section changes, in both aspects", () => {
    const slowed = (rate: 0.5 | 0.25) => synced({ slowMotion: [{ id: "s1", t: 124, length: 2, rate }] });
    for (const aspect of ["16:9", "9:16"] as const) {
      expect(key(slowed(0.5), aspect)).not.toBe(key(synced(), aspect));
      expect(key(slowed(0.25), aspect)).not.toBe(key(slowed(0.5), aspect));
    }
  });

  it("ignores effects outside the clip's window", () => {
    expect(key(synced({ drawings: [{ ...drawing, t: 190 }], slowMotion: [{ id: "s1", t: 150, length: 2, rate: 0.5 }] }))).toBe(key(synced()));
  });
});

describe("highlightContentKey for a project's stretches", () => {
  const range = (start: number, end: number, extra: Partial<Extract<HighlightContentSegment, { kind: "range" }>> = {}): HighlightContentSegment => ({ kind: "range", matchId: "m1", start, end, ...extra });
  const key = (segs: HighlightContentSegment[], aspect: "9:16" | "16:9" = "9:16") => highlightContentKey(segs, 0, 0, aspect);

  it("follows the ends of each stretch", () => {
    expect(key([range(10, 14)])).toBe(key([range(10, 14)]));
    expect(key([range(10, 14)])).not.toBe(key([range(10, 14.5)]));
    expect(key([range(10, 14), range(20, 22)])).not.toBe(key([range(20, 22), range(10, 14)]));
  });

  it("follows the pan in 9:16 only, and the effects and overlays", () => {
    const panned = range(10, 14, { cropKeyframes: [{ t: 11, cx: 0.3 }] });
    expect(key([panned])).not.toBe(key([range(10, 14)]));
    expect(key([panned], "16:9")).toBe(key([range(10, 14)], "16:9"));
    expect(key([range(10, 14, { slowMotion: [{ id: "s", t: 11, length: 1, rate: 0.5 }] })])).not.toBe(key([range(10, 14)]));
    expect(key([range(10, 14, { overlays: [{ pngBase64: "AAAA" }] })])).not.toBe(key([range(10, 14)]));
  });
});
