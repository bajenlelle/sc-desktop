import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent, SyncPoint } from "../../types/match";
import {
  clipRangeWords,
  clockAt,
  clockWords,
  composerWindow,
  composerWindowStale,
  customClipTitle,
  filterKeyOf,
  lengthWords,
  moveEdge,
  periodAt,
  personOf,
  recordingWindow,
  setEdgeAt,
  snapTo,
  timeCustomClips,
  type ClockPlay,
  type ClockWhistle,
  type TimedCustomClip,
} from "../clip-composer";
import type { CustomClip } from "../custom-clip";
import { gameFlow } from "../game-flow";
import { EMPTY_GAME_FILTERS, gameFiltersActive, gameRows, keepCustomClip, keepPlay, type GameFilters } from "../game-list";
import { buildGameTimeline } from "../game-timeline";
import { EMPTY_PLAY_FILTERS } from "../play-filters";

const CLIP_A = "0b6f1a52-3c3a-4d55-9a1f-2f8c1d3e4a5b";
const CLIP_B = "9d1c0e77-1111-4c2b-8d4e-5f6a7b8c9d0e";

const clip = (id: string, start: number, end: number, over: Partial<CustomClip> = {}): CustomClip => ({
  id,
  userId: "u",
  orgId: "o",
  matchId: "m",
  start,
  end,
  anchorEventId: null,
  anchorAt: null,
  anchorIsKey: false,
  edgesSet: false,
  name: null,
  players: [],
  createdAt: "2026-12-11T10:00:00Z",
  updatedAt: "2026-12-11T10:00:00Z",
  ...over,
});

const play = (period: number, time: number, clock: string): ClockPlay => ({ event: { period, gameClockTime: clock }, time });

describe("the edges of a clip being made", () => {
  it("moves one edge and stops it at the shortest and the longest a clip may be", () => {
    expect(moveEdge({ start: 100, end: 130 }, "start", 90, null)).toEqual({ start: 90, end: 130 });
    expect(moveEdge({ start: 100, end: 130 }, "start", 140, null)).toEqual({ start: 129, end: 130 });
    expect(moveEdge({ start: 100, end: 130 }, "end", 50, null)).toEqual({ start: 100, end: 101 });
    expect(moveEdge({ start: 100, end: 130 }, "end", 2000, null)).toEqual({ start: 100, end: 700 });
    expect(moveEdge({ start: 700, end: 730 }, "start", 0, null)).toEqual({ start: 130, end: 730 });
  });

  it("keeps a clip inside the video", () => {
    expect(moveEdge({ start: 5, end: 20 }, "start", -3, 100)).toEqual({ start: 0, end: 20 });
    expect(moveEdge({ start: 80, end: 90 }, "end", 120, 100)).toEqual({ start: 80, end: 100 });
  });

  it("sets an edge at the playhead, and moves the whole clip there when the playhead is past the other edge", () => {
    expect(setEdgeAt({ start: 100, end: 130 }, "start", 110, null)).toEqual({ start: 110, end: 130 });
    expect(setEdgeAt({ start: 100, end: 130 }, "end", 125, null)).toEqual({ start: 100, end: 125 });
    // I after the end: the 30 s clip starts at the playhead.
    expect(setEdgeAt({ start: 100, end: 130 }, "start", 200, null)).toEqual({ start: 200, end: 230 });
    // O before the start: it ends there.
    expect(setEdgeAt({ start: 100, end: 130 }, "end", 50, null)).toEqual({ start: 20, end: 50 });
    // At the video's end the moved clip is cut at it.
    expect(setEdgeAt({ start: 100, end: 130 }, "start", 290, 300)).toEqual({ start: 290, end: 300 });
  });

  it("snaps to the nearest play within reach, else stays", () => {
    expect(snapTo(10.4, [8, 10, 11], 0.5)).toBe(10);
    expect(snapTo(10.6, [8, 10, 11], 0.5)).toBe(11);
    expect(snapTo(12, [8, 10], 0.5)).toBe(12);
  });

  it("shows the clip's length again either side of it (10 s to a minute), inside the video", () => {
    expect(composerWindow({ start: 100, end: 130 }, 1000)).toEqual({ from: 70, to: 160 });
    expect(composerWindow({ start: 100, end: 105 }, 1000)).toEqual({ from: 90, to: 115 });
    expect(composerWindow({ start: 100, end: 300 }, 1000)).toEqual({ from: 40, to: 360 });
    expect(composerWindow({ start: 10, end: 40 }, 50)).toEqual({ from: 0, to: 50 });
  });

  it("moves the strip only when an edge leaves it or comes near its end", () => {
    const win = { from: 70, to: 170 };
    expect(composerWindowStale({ start: 100, end: 130 }, win, 1000)).toBe(false);
    expect(composerWindowStale({ start: 100, end: 165 }, win, 1000)).toBe(true);
    expect(composerWindowStale({ start: 72, end: 130 }, win, 1000)).toBe(true);
    // Against the video's own start or end there is nothing to move to.
    expect(composerWindowStale({ start: 1, end: 30 }, { from: 0, to: 60 }, 60)).toBe(false);
    expect(composerWindowStale({ start: 30, end: 59 }, { from: 0, to: 60 }, 60)).toBe(false);
  });

  it("gives a recording room ahead to run into, and moves less often as it grows", () => {
    // Just started: ten seconds before, half a minute ahead.
    expect(recordingWindow({ start: 40, end: 41 }, 1000)).toEqual({ from: 30, to: 71 });
    // Each time the end comes near the strip's end, the next stretch puts it about three fifths along.
    let range = { start: 40, end: 41 };
    let win = recordingWindow(range, 1000);
    const moves: number[] = [];
    for (let end = 41; end < 400; end += 0.25) {
      range = { start: 40, end };
      if (!composerWindowStale(range, win, 1000)) continue;
      moves.push(end);
      win = recordingWindow(range, 1000);
      const along = (end - win.from) / (win.to - win.from);
      expect(along).toBeGreaterThan(0.55);
      expect(along).toBeLessThan(0.65);
    }
    const gaps = moves.slice(1).map((m, i) => m - moves[i]);
    expect(gaps.every((g, i) => i === 0 || g >= gaps[i - 1]), "further apart each time").toBe(true);
    expect(moves.length, "a handful of moves over six minutes").toBeLessThan(8);
    // Never past the video's end.
    expect(recordingWindow({ start: 100, end: 115 }, 120)).toEqual({ from: 85, to: 120 });
  });
});

describe("the game clock at a second of the video", () => {
  const plays = [play(2, 100, "05:00"), play(2, 120, "04:40"), play(2, 160, "04:30")];

  it("counts down from the play before, never below the play after", () => {
    expect(clockAt(100, 2, plays)).toBe(300);
    expect(clockAt(110, 2, plays)).toBe(290);
    // A stoppage between 120 and 160: the clock stands at the next play's reading.
    expect(clockAt(150, 2, plays)).toBe(270);
    // Before the first play: counting down to it.
    expect(clockAt(90, 2, plays)).toBe(310);
  });

  it("is null where the feed keeps no clock", () => {
    expect(clockAt(110, 2, [play(2, 100, ""), play(2, 120, "")])).toBeNull();
    expect(clockAt(110, 3, plays)).toBeNull();
  });

  it("stands still while the clock is stopped and runs from where it started again", () => {
    const whistles: ClockWhistle[] = [
      { period: 2, stop: 130, start: 150, clock: "04:31" },
      { period: 2, stop: 175, start: null, clock: "04:10" },
    ];
    expect(clockAt(140, 2, plays, whistles)).toBe(271);
    expect(clockAt(160, 2, plays, whistles)).toBe(261);
    // Never past the next stop's reading.
    expect(clockAt(174, 2, plays, whistles)).toBe(250);
    // Before the first whistle: counting down to it.
    expect(clockAt(120, 2, plays, whistles)).toBe(281);
  });

  it("says where a clip runs in the game's own terms", () => {
    const where = { periodAt: () => 2, clockAt: (t: number) => clockAt(t, 2, plays) };
    expect(clipRangeWords({ start: 100, end: 131 }, where)).toBe("Q2 5:00 → 4:30 · 31 s");
    expect(clipRangeWords({ start: 100, end: 131 }, { periodAt: () => 2, clockAt: () => null })).toBe("Q2 · 31 s");
    expect(clipRangeWords({ start: 100, end: 131 }, { periodAt: () => null, clockAt: () => null })).toBe("31 s");
    const crossing = { periodAt: (t: number) => (t < 120 ? 1 : 2), clockAt: (t: number, p: number) => (p === 1 ? 12 : 588) };
    expect(clipRangeWords({ start: 100, end: 150 }, crossing)).toBe("Q1 0:12 → Q2 9:48 · 50 s");
    expect(clockWords(7)).toBe("0:07");
    expect(lengthWords(65)).toBe("1:05");
  });
});

describe("a coach's own clips beside the plays", () => {
  const bands = [
    { period: 1, start: 100, end: 700 },
    { period: 2, start: 800, end: 1400 },
  ];

  it("places each clip in its period, one in a break with the period before it", () => {
    expect(periodAt(bands, 50)).toBe(1);
    expect(periodAt(bands, 750)).toBe(1);
    expect(periodAt(bands, 900)).toBe(2);
    expect(periodAt([], 10)).toBeNull();
    const timed = timeCustomClips([clip(CLIP_B, 900, 920), clip(CLIP_A, 300, 330)], [], null, bands);
    expect(timed.map((t) => [t.key, t.period])).toEqual([
      [`m:c:${CLIP_A}`, 1],
      [`m:c:${CLIP_B}`, 2],
    ]);
  });

  it("follows its anchor play when the sync moves", () => {
    const e: PlayByPlayEvent = { eventId: 5, type: "2pt", subType: "", period: 1, gameClockTime: "05:00", realWorldTime: "2026-10-10T13:05:00Z", isSuccessful: 1, qualifiers: [] };
    const sync = { syncVideoTime: 10, syncRealWorldTime: "2026-10-10T13:00:00Z" } as SyncPoint;
    // Saved when the play was at 310; the sync now has it at 310 too, then 20 s later.
    const saved = clip(CLIP_A, 300, 330, { anchorEventId: 5, anchorAt: 310 });
    expect(timeCustomClips([saved], [e], sync, bands)[0]).toMatchObject({ start: 300, end: 330 });
    const moved = { ...sync, syncVideoTime: 30 };
    expect(timeCustomClips([saved], [e], moved, bands)[0]).toMatchObject({ start: 320, end: 350 });
  });

  it("is called by its name, else its labels, else its key play, else Clip", () => {
    expect(customClipTitle({ name: "Press break" }, "3PT made", ["Defence"])).toBe("Press break");
    expect(customClipTitle({ name: "  " }, "3PT made", ["Defence"])).toBe("Defence");
    expect(customClipTitle({ name: "  " }, "3PT made")).toBe("3PT made");
    expect(customClipTitle({ name: "  " }, null, ["Defence", "Zone"])).toBe("Defence, Zone");
    expect(customClipTitle({ name: null })).toBe("Clip");
  });

  it("keys its people as the filters key players, and takes them from a play", () => {
    expect(filterKeyOf({ teamNumber: 1, playerId: 7, pno: 4, name: "A" })).toBe("id:7");
    expect(filterKeyOf({ teamNumber: 2, playerId: 7, pno: 4, name: "A", source: "profixio" })).toBe("px:7");
    expect(personOf({ player: { playerId: 7, pno: 4, firstName: "Ida", familyName: "Lind", teamNumber: 2 } })).toEqual({ teamNumber: 2, playerId: 7, pno: 4, name: "Ida Lind" });
    expect(personOf({ player: null })).toBeNull();
  });
});

describe("the game's list with the coach's own clips", () => {
  const TIP = "2026-01-10T17:00:00Z";
  const at = (s: number) => new Date(new Date(TIP).getTime() + s * 1000).toISOString();
  const ev = (eventId: number, period: number, seconds: number): PlayByPlayEvent => ({
    eventId,
    type: "2pt",
    subType: "layup",
    period,
    gameClockTime: "05:00",
    realWorldTime: at(seconds),
    isSuccessful: 1,
    eventTeam: { teamCode: "", teamName: "Home", teamNumber: 1 },
    qualifiers: [],
  });
  const events = [ev(1, 1, 10), ev(2, 1, 40), ev(3, 2, 1010)];
  const sync: SyncPoint = { syncVideoTime: 100, syncRealWorldTime: TIP };
  const timeline = buildGameTimeline({ matchId: "m", events, sync, marks: null });
  const flow = gameFlow(events);
  const timed = (id: string, start: number, end: number, period: number, over: Partial<CustomClip> = {}): TimedCustomClip => ({
    kind: "custom",
    key: `m:c:${id}`,
    clip: clip(id, start, end, over),
    start,
    end,
    period,
  });
  // The plays are at 110, 140 (Q1) and 1110 (Q2) in the video.
  const customs = [timed(CLIP_A, 120, 150, 1, { players: [{ teamNumber: 1, playerId: 9, pno: 3, name: "Ida Lind" }] }), timed(CLIP_B, 1200, 1220, 2)];
  const rows = (filters: GameFilters, labelsOf?: (key: string) => ReadonlySet<string> | undefined) =>
    gameRows({ timeline, keep: keepPlay(filters, { moments: new Map(), labelsOf }), filters, flow, customs, keepCustom: keepCustomClip(filters, { labelsOf }) });

  it("lists each clip where it ends, after the plays it holds, and counts it in its period's header", () => {
    const out = rows(EMPTY_GAME_FILTERS);
    // Clip A starts at 120, before the play at 140, and ends at 150: it is listed after that play.
    expect(out.map((r) => r.key)).toEqual(["period:1", "m:1", "m:2", `m:c:${CLIP_A}`, "end:1", "period:2", "m:3", `m:c:${CLIP_B}`, "end:2"]);
    expect(out[0]).toMatchObject({ plays: 2, clips: 1 });
  });

  it("lists a clip that ends before a play ahead of it, whenever it starts", () => {
    const early = [timed(CLIP_A, 100, 130, 1)];
    const out = gameRows({ timeline, keep: () => true, filters: EMPTY_GAME_FILTERS, flow, customs: early });
    expect(out.map((r) => r.key).slice(0, 4)).toEqual(["period:1", "m:1", `m:c:${CLIP_A}`, "m:2"]);
  });

  it("lists clips alone under Kind is Your clips", () => {
    const filters: GameFilters = { ...EMPTY_GAME_FILTERS, kind: "custom" };
    expect(gameFiltersActive(filters)).toBe(true);
    expect(rows(filters).filter((r) => r.kind === "play" || r.kind === "custom").map((r) => r.key)).toEqual([`m:c:${CLIP_A}`, `m:c:${CLIP_B}`]);
  });

  it("keeps clips under the quarters, the players and the labels, and leaves them out under a play's own filters", () => {
    const listed = (filters: GameFilters, labelsOf?: (key: string) => ReadonlySet<string> | undefined) =>
      rows(filters, labelsOf)
        .filter((r) => r.kind === "custom")
        .map((r) => r.key);
    expect(listed({ ...EMPTY_GAME_FILTERS, play: { ...EMPTY_PLAY_FILTERS, periods: new Set([2]) } })).toEqual([`m:c:${CLIP_B}`]);
    expect(listed({ ...EMPTY_GAME_FILTERS, play: { ...EMPTY_PLAY_FILTERS, players: new Set(["id:9"]) } })).toEqual([`m:c:${CLIP_A}`]);
    const labelled = (key: string) => (key === `m:c:${CLIP_B}` ? new Set(["press"]) : undefined);
    expect(listed({ ...EMPTY_GAME_FILTERS, play: { ...EMPTY_PLAY_FILTERS, labels: new Set(["press"]) } }, labelled)).toEqual([`m:c:${CLIP_B}`]);
    expect(listed({ ...EMPTY_GAME_FILTERS, play: { ...EMPTY_PLAY_FILTERS, types: new Set(["2pt"]) } })).toEqual([]);
    expect(listed({ ...EMPTY_GAME_FILTERS, team: 1 })).toEqual([]);
  });

  it("reads a view remembered before clips existed as every kind", () => {
    const old = { ...EMPTY_GAME_FILTERS } as GameFilters;
    delete old.kind;
    expect(gameFiltersActive(old)).toBe(false);
    expect(rows(old).some((r) => r.kind === "custom")).toBe(true);
  });
});

describe("the game clock from the plays alone", async () => {
  const { gameClockAt } = await import("../clip-composer");
  it("takes the period of the play before, else the one after", () => {
    const plays = [play(1, 100, "01:00"), play(2, 300, "10:00"), play(2, 330, "09:30")];
    expect(gameClockAt(310, plays)).toEqual({ period: 2, clock: 590 });
    expect(gameClockAt(50, plays)).toEqual({ period: 1, clock: 110 });
    expect(gameClockAt(10, [])).toBeNull();
  });
});
