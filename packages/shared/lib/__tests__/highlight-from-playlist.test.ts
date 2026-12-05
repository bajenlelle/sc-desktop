import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent, PlaylistItem, SyncPoint } from "../../types/match";
import { clipBounds, computeVideoTime } from "../clip-timing";
import { projectFromPlaylist, type PlaylistGame } from "../highlight-from-playlist";
import { HIGHLIGHT_PROJECT_MAX_ITEMS, parseProject, type HighlightClipItem } from "../highlight-project";

const T0 = Date.UTC(2026, 10, 20, 18, 0, 0);
const SYNC = { syncVideoTime: 100, syncRealWorldTime: new Date(T0).toISOString() } as SyncPoint;
let id = 1;
function play(sec: number, type: string, over: Partial<PlayByPlayEvent> = {}): PlayByPlayEvent {
  return {
    eventId: id++, type, subType: "jumpshot", period: 1, gameClockTime: "05:00", realWorldTime: new Date(T0 + sec * 1000).toISOString(),
    isSuccessful: 1, player: { playerId: 77, pno: 7, firstName: "Probe", familyName: "Player", teamNumber: 1 },
    eventTeam: null, qualifiers: [], scoreHome: 10, scoreAway: 8, ...over,
  };
}
const shot = play(60, "2pt");
const turnover = play(120, "turnover", { isSuccessful: 0 });
const game: PlaylistGame = { id: "m1", sourceGameId: "g9", homeTeam: { name: "Home Club" }, awayTeam: { name: "Away Club" }, date: "2026-11-20", syncPoint: SYNC, events: [shot, turnover] };
const sample: PlaylistGame = { ...game, id: "demo", isDemo: true, events: [play(30, "3pt")] };
const games = new Map([["m1", game], ["demo", sample]]);
let n = 0;
const newId = () => `n${++n}`;
const run = (items: PlaylistItem[], format: "16:9" | "9:16" = "16:9") =>
  projectFromPlaylist({ items, games, preRoll: 10, postRoll: 3, format, origin: { id: "pl1", name: "Defence" }, newId });

describe("a video made from a playlist", () => {
  it("keeps each clip's stretch: the play, the playlist's clip length and the clip's trim", () => {
    const { doc } = run([{ type: "clip", matchId: "m1", eventId: shot.eventId, preRollOffset: -4, postRollOffset: 1 }]);
    const clip = doc.items[0] as HighlightClipItem;
    const at = computeVideoTime(shot, SYNC)!;
    const b = clipBounds(at, 10, 3, -4, 1);
    expect([clip.in, clip.out]).toEqual([b.start, b.end]);
    expect(clip.trimmed).toBe(true);
    expect(clip.source).toEqual({ matchId: "m1", playKey: `m1:${shot.eventId}`, eventIds: [shot.eventId], anchorEventId: shot.eventId, anchorAt: at });
  });

  it("carries drawings, slow motion, the vertical crop and the note", () => {
    const drawings = [{ id: "d1", t: 158, hold: 2, shapes: [] }];
    const slowMotion = [{ id: "s1", t: 157, length: 1, rate: 0.5 as const }];
    const cropKeyframes = [{ t: 155, cx: 0.4 }, { t: 160, cx: 0.6 }];
    const { doc } = run([{ type: "clip", matchId: "m1", eventId: shot.eventId, drawings, slowMotion, cropKeyframes, note: " Watch the screen " }], "9:16");
    const clip = doc.items[0] as HighlightClipItem;
    expect(clip.drawings).toEqual(drawings);
    expect(clip.slows).toEqual(slowMotion);
    expect(clip.crop).toEqual({ mode: "manual", keyframes: cropKeyframes });
    expect(clip.texts).toEqual([{ id: expect.any(String), role: "text", text: "Watch the screen", pos: "lower" }]);
    expect(doc.format).toBe("9:16");
  });

  it("is its own kind of video: no subject's plays, the playlist as its origin, every play kind welcome", () => {
    const { doc, copied } = run([
      { type: "clip", matchId: "m1", eventId: turnover.eventId },
      { type: "text", id: "t1", text: "Second half", durationSeconds: 4 },
    ]);
    expect(doc).toMatchObject({ preset: "custom", subject: { kind: "clips" }, origin: { kind: "playlist", id: "pl1", name: "Defence" }, targetSeconds: 0 });
    expect(doc.items[1]).toMatchObject({ kind: "card", seconds: 4, card: { type: "text", text: "Second half" } });
    expect(doc.games).toEqual([{ matchId: "m1", sourceGameId: "g9", title: "Home Club – Away Club", date: "2026-11-20" }]);
    expect(copied).toEqual({ clips: 1, cards: 1 });
    expect(parseProject(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });

  it("leaves out and counts what it can't copy", () => {
    const { doc, left } = run([
      { type: "text", id: "s", text: "12 pts", durationSeconds: 4, card: { kind: "player" } as never },
      { type: "clip", matchId: "demo", eventId: sample.events[0].eventId },
      { type: "clip", matchId: "m1", eventId: 99999 },
      { type: "clip", matchId: "gone", eventId: 1 },
    ]);
    expect(doc.items).toEqual([]);
    expect(left).toEqual({ unplaced: 2, sample: 1, statsCards: 1, overLimit: 0 });
  });

  it("stops at the project's limit, counting the rest", () => {
    const many: PlaylistItem[] = Array.from({ length: HIGHLIGHT_PROJECT_MAX_ITEMS + 3 }, (_, i) => ({ type: "text", id: `t${i}`, text: `${i}`, durationSeconds: 2 }));
    const { doc, left } = run(many);
    expect(doc.items).toHaveLength(HIGHLIGHT_PROJECT_MAX_ITEMS);
    expect(left.overLimit).toBe(3);
  });
});
