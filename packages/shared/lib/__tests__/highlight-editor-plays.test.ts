import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent, SyncPoint } from "../../types/match";
import { eventWindow, nearestPlay, subjectPlays } from "../highlight-games";
import { highlightCandidates } from "../highlight-picks";
import { clipFromPlay, createProject, customClip, duplicateItem, fillToTarget, projectSeconds, trimClip, type HighlightClipItem } from "../highlight-project";

const T0 = Date.UTC(2026, 10, 20, 18, 0, 0);
const SYNC = { syncVideoTime: 100, syncRealWorldTime: new Date(T0).toISOString() } as SyncPoint;
let id = 1;
function ev(sec: number, type: string, over: Partial<PlayByPlayEvent> = {}, playerId = 77): PlayByPlayEvent {
  return {
    eventId: id++, type, subType: "jumpshot", period: 1, gameClockTime: "05:00", realWorldTime: new Date(T0 + sec * 1000).toISOString(),
    isSuccessful: 1, player: { playerId, pno: 7, firstName: "Probe", familyName: "Player", teamNumber: 1 },
    eventTeam: null, qualifiers: [], ...over,
  };
}

const events = [
  ev(30, "3pt"),
  ev(32, "assist", {}, 12),
  ev(60, "rebound", { subType: "defensive" }),
  ev(90, "assist"),
  ev(95, "2pt", {}, 12),
  ev(120, "2pt", { isSuccessful: 0 }),
  ev(150, "rebound", { subType: "offensivedeadball" }),
  ev(200, "block"),
];
const game = { id: "m1", events };

describe("subjectPlays", () => {
  it("lists the suggestions, the assists and the rebounds, in game order", () => {
    const plays = subjectPlays(game, "77");
    expect(plays.map((p) => p.kind)).toEqual(["three", "rebound", "assist", "block"]);
    expect(plays[0].candidate).not.toBeNull();
    expect(plays[1].candidate).toBeNull();
    expect(plays[1].key).toBe(`m1:${events[2].eventId}`);
  });
});

describe("windows and nearest plays", () => {
  it("puts a single play's window around it", () => {
    expect(eventWindow(events[3], SYNC)).toEqual({ start: 185, end: 192.5 });
    expect(eventWindow(events[3], undefined)).toBeNull();
  });

  it("finds the play nearest a second of the video", () => {
    expect(nearestPlay(events, SYNC, 196)).toEqual({ eventId: events[4].eventId, at: 195 });
    expect(nearestPlay(events, undefined, 196)).toBeNull();
  });
});

describe("clips the user adds", () => {
  const plays = subjectPlays(game, "77");

  it("starts an assist centred and a suggestion waiting for framing", () => {
    const assist = clipFromPlay(plays[2], SYNC, true, "a")!;
    expect(assist.crop).toEqual({ mode: "centre" });
    expect(assist.source.playKey).toBe(plays[2].key);
    expect(clipFromPlay(plays[0], SYNC, true, "t")!.crop).toEqual({ mode: "pending" });
  });

  it("cuts a stretch by hand, following the play nearest it", () => {
    const clip = customClip("m1", 210, 204, { eventId: 9, at: 206 }, "c");
    expect([clip.in, clip.out, clip.trimmed, clip.source.playKey, clip.source.anchorAt]).toEqual([204, 210, true, null, 206]);
  });
});

describe("duplicate and fill", () => {
  const candidates = highlightCandidates({ matchId: "m1", events: [ev(30, "3pt"), ev(60, "2pt"), ev(90, "2pt"), ev(120, "3pt"), ev(160, "block")] }, 77);
  let n = 0;
  const newId = () => `x${++n}`;
  const doc = createProject({
    preset: "single_play",
    subject: { kind: "player", personKey: "77", name: "Probe", number: "7", teamName: null },
    games: [{ game: { matchId: "m1", title: "A – B", date: "2026-11-20" }, syncPoint: SYNC, candidates }],
    framing: false,
    newId,
  });

  it("puts a copy right after the item", () => {
    const twice = duplicateItem(doc, doc.items[0].id, "copy");
    expect(twice.items.map((i) => i.id)).toEqual([doc.items[0].id, "copy"]);
    expect(duplicateItem(doc, "nope", "copy")).toBe(doc);
  });

  it("adds the next best plays until the video reaches its target", () => {
    const filled = fillToTarget({ ...doc, targetSeconds: 20 }, candidates, () => SYNC, false, newId);
    expect(filled.items.length).toBeGreaterThan(doc.items.length);
    expect(projectSeconds(filled)).toBeGreaterThanOrEqual(20);
    const keys = filled.items.map((i) => (i as HighlightClipItem).source.playKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(fillToTarget(filled, candidates, () => SYNC, false, newId)).toBe(filled);
  });
});

describe("trimClip", () => {
  const candidates = highlightCandidates({ matchId: "m1", events: [ev(30, "3pt")] }, 77);
  const doc = createProject({
    preset: "single_play",
    subject: { kind: "player", personKey: "77", name: "Probe", number: "7", teamName: null },
    games: [{ game: { matchId: "m1", title: "A – B", date: "2026-11-20" }, syncPoint: SYNC, candidates }],
    framing: false,
    newId: () => "only",
  });
  const clip = () => (doc.items[0] as HighlightClipItem);

  it("moves an end and marks the clip trimmed", () => {
    const t = trimClip(doc, "only", { in: clip().in - 1 }).items[0] as HighlightClipItem;
    expect([t.in, t.out, t.trimmed]).toEqual([clip().in - 1, clip().out, true]);
  });

  it("keeps a second between the ends and never starts before the video", () => {
    const short = trimClip(doc, "only", { in: clip().out - 0.2 }).items[0] as HighlightClipItem;
    expect(short.out - short.in).toBeCloseTo(1, 6);
    expect(short.out).toBe(clip().out);
    const early = trimClip(doc, "only", { in: -5 }).items[0] as HighlightClipItem;
    expect(early.in).toBe(0);
    expect(trimClip(doc, "only", { in: clip().in })).toBe(doc);
  });
});
