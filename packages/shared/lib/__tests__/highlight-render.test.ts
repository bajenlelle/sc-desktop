import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent } from "../../types/match";
import { highlightCandidates } from "../highlight-picks";
import { finalScore, hookOverlay, labelOverlay, playLabel, playScore, type HookGame } from "../highlight-render";

const T0 = Date.UTC(2026, 8, 19, 14, 0, 0);
let id = 1;
function play(sec: number, type: string, over: Partial<PlayByPlayEvent> = {}, team = 2): PlayByPlayEvent {
  return {
    eventId: id++, type, subType: "", period: 1, gameClockTime: "02:23", realWorldTime: new Date(T0 + sec * 1000).toISOString(),
    isSuccessful: 1, player: { playerId: 2001, pno: 2, firstName: "Alex", familyName: "Berg", teamNumber: team },
    eventTeam: null, qualifiers: [], ...over,
  };
}
const game: HookGame = { homeTeam: "Huddinge Basketklubb", awayTeam: "Fryshuset Basketbollklubb", line: "22 pts · 6 reb", finalScore: "59–76" };

describe("labels", () => {
  it("names the play", () => {
    const [dunk, three, steal] = highlightCandidates({ matchId: "g1", events: [
      play(10, "2pt", { subType: "dunk" }), play(20, "3pt"), play(30, "steal"),
    ] }, 2001);
    expect([playLabel(dunk), playLabel(three), playLabel(steal)]).toEqual(["Dunk", "3PT made", "Steal"]);
  });

  it("joins a steal and its basket, and says and one", () => {
    const [c] = highlightCandidates({ matchId: "g1", events: [play(10, "steal"), play(13, "2pt", { subType: "dunk" })] }, 2001);
    expect(playLabel(c)).toBe("Steal + dunk");
    const [a] = highlightCandidates({ matchId: "g1", events: [play(40, "2pt"), play(41, "foulon")] }, 2001);
    expect(playLabel(a)).toBe("2PT made, and one");
  });

  it("puts the player's team first in the score", () => {
    expect(playScore(play(1, "2pt", { scoreHome: 17, scoreAway: 19 }))).toBe("19–17");
    expect(playScore(play(1, "2pt", { scoreHome: 17, scoreAway: 19 }, 1))).toBe("17–19");
    expect(playScore(play(1, "2pt"))).toBeNull();
  });

  it("reads the final score from the last scoring row", () => {
    expect(finalScore([play(1, "2pt", { scoreHome: 2, scoreAway: 0 }), play(2, "rebound"), play(3, "3pt", { scoreHome: 59, scoreAway: 76 }), play(4, "foul")])).toBe("59–76");
  });
});

describe("overlays", () => {
  const [a] = highlightCandidates({ matchId: "g1", events: [play(60, "3pt", { scoreHome: 10, scoreAway: 13 })] }, 2001);

  it("puts the player and the result on the hook", () => {
    expect(hookOverlay(a, game, { name: "Alex Berg", number: "2" })).toEqual({ kind: "hook", line: "22 pts · 6 reb", who: "#2 Alex Berg · Huddinge 59–76 Fryshuset" });
    expect(hookOverlay(a, { ...game, finalScore: null }, { name: "", number: null })).toMatchObject({ who: "Alex Berg · Huddinge – Fryshuset" });
  });

  it("labels a play like its row", () => {
    expect(labelOverlay(a)).toEqual({ kind: "label", clock: "Q1 02:23", play: "3PT made", score: "13–10", kindOf: "three" });
  });
});
