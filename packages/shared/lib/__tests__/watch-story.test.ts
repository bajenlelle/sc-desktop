import { describe, expect, it } from "vitest";
import { myPart, scoreAfter, shotSpot, storyBarMode } from "../watch-story";
import type { PlayByPlayEvent } from "../../types/match";

const ev = (over: Partial<PlayByPlayEvent>): PlayByPlayEvent => ({
  eventId: 1,
  type: "2pt",
  subType: "jumpshot",
  period: 1,
  gameClockTime: "06:26",
  realWorldTime: "2026-12-05T17:00:00Z",
  isSuccessful: 1,
  player: { playerId: 77, pno: 7, firstName: "Ali", familyName: "K", teamNumber: 1 },
  eventTeam: { teamCode: "FRY", teamName: "Fryshuset", teamNumber: 1 },
  qualifiers: [],
  ...over,
});

describe("scoreAfter", () => {
  it("says who a made shot went up for and how much", () => {
    expect(scoreAfter(ev({ type: "3pt", scoreHome: 34, scoreAway: 31 }))).toEqual({ home: 34, away: 31, scored: 1, points: 3 });
    expect(
      scoreAfter(ev({ type: "freethrow", scoreHome: 10, scoreAway: 12, player: { playerId: 9, pno: 9, firstName: "B", familyName: "C", teamNumber: 2 } })),
    ).toEqual({ home: 10, away: 12, scored: 2, points: 1 });
  });

  it("has no scorer for a miss or a steal, and nothing without a running score", () => {
    expect(scoreAfter(ev({ isSuccessful: 0, scoreHome: 34, scoreAway: 31 }))?.scored).toBeNull();
    expect(scoreAfter(ev({ type: "steal", scoreHome: 34, scoreAway: 31 }))).toEqual({ home: 34, away: 31, scored: null, points: 0 });
    expect(scoreAfter(ev({}))).toBeNull();
  });
});

describe("shotSpot", () => {
  it("folds a far-end shot onto the left basket and measures it", () => {
    const s = shotSpot(ev({ type: "3pt", x: 80, y: 50 }))!;
    expect(s.x).toBe(20);
    expect(s.y).toBe(50);
    expect(s.made).toBe(true);
    expect(s.metres).toBeCloseTo(4, 0);
  });

  it("is null for plays that aren't field goals or have no position", () => {
    expect(shotSpot(ev({ type: "steal", x: 10, y: 10 }))).toBeNull();
    expect(shotSpot(ev({ type: "2pt" }))).toBeNull();
  });
});

describe("myPart", () => {
  it("knows the player who made the play and the ones on court", () => {
    expect(myPart(ev({}), "77")).toBe("actor");
    expect(myPart(ev({ onCourtHome: [77, 12], onCourtAway: [5] }), "12")).toBe("court");
    expect(myPart(ev({ onCourtHome: [77], onCourtAway: [5] }), "5")).toBe("court");
    expect(myPart(ev({ onCourtHome: [77] }), "99")).toBeNull();
    expect(myPart(ev({}), null)).toBeNull();
  });
});

describe("storyBarMode", () => {
  it("draws segments for a normal playlist and one line for a long one", () => {
    expect(storyBarMode(20)).toBe("segments");
    expect(storyBarMode(80)).toBe("line");
  });
});
