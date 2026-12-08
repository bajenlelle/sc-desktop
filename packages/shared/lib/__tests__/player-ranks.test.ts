import { describe, expect, it } from "vitest";
import { bestRank, leagueRanks, rankLabel, type RankablePlayer } from "../player-ranks";

const p = (personId: string, gp: number, ppg: number, bpg: number | null = 0): RankablePlayer => ({
  personId,
  line: { gp, ppg, rpg: 1, apg: 1, spg: 1, bpg },
});

describe("leagueRanks", () => {
  const players = [p("a", 10, 20, 2), p("b", 10, 15, 0.5), p("c", 9, 15, 1), p("d", 2, 30, 3), p("e", 5, 5, null)];

  it("ranks among players with half the games or more, ties sharing a place", () => {
    expect(leagueRanks(players, "b").ppg).toEqual({ rank: 2, of: 4 });
    expect(leagueRanks(players, "c").ppg).toEqual({ rank: 2, of: 4 });
    expect(leagueRanks(players, "c").bpg).toEqual({ rank: 2, of: 4 });
  });

  it("leaves out a player who hasn't played enough, and a stat they have no value for", () => {
    expect(leagueRanks(players, "d")).toEqual({});
    expect(leagueRanks(players, "e").bpg).toBeUndefined();
    expect(leagueRanks(players, "zz")).toEqual({});
  });
});

describe("rankLabel", () => {
  it("names a top-ten place", () => {
    expect(rankLabel({ rank: 9, of: 135 })).toEqual({ kind: "place", place: 9 });
  });

  it("rounds a top share up, never claiming more", () => {
    expect(rankLabel({ rank: 29, of: 135 })).toEqual({ kind: "top", percent: 25 });
    expect(rankLabel({ rank: 13, of: 135 })).toEqual({ kind: "top", percent: 10 });
  });

  it("says nothing below the middle or in a tiny field", () => {
    expect(rankLabel({ rank: 80, of: 135 })).toBeNull();
    expect(rankLabel({ rank: 1, of: 6 })).toBeNull();
    expect(rankLabel(undefined)).toBeNull();
  });
});

describe("bestRank", () => {
  it("picks the stat with the lowest place", () => {
    expect(bestRank({ ppg: { rank: 29, of: 135 }, bpg: { rank: 9, of: 135 } })).toEqual({ stat: "bpg", rank: { rank: 9, of: 135 } });
    expect(bestRank({})).toBeNull();
  });
});
