import { describe, expect, it } from "vitest";
import { gamePoints, gameShooting, gameSmallLine, pointsRecord } from "../game-log-lines";
import { PLAYER_COPY } from "../player-copy";
import { playerGames, type PlayerGamesResponse } from "../player-games";
import type { GeniusFixture } from "../genius";
import type { GameLine } from "../stat-lines";

const line = (over: Partial<GameLine>): GameLine => ({
  min: 1200, pts: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, oreb: 0, dreb: 0, ast: 0, stl: 0, blk: 0, tov: 0, pf: 0, pm: 0,
  ...over,
});

const fixture = (matchId: number, time: string, home: [number, string, string], away: [number, string, string]): GeniusFixture => ({
  matchId, matchTimeUTC: time, matchStatus: "COMPLETE", matchType: "REGULAR", statsSource: "", venueName: "",
  competitors: [
    { teamId: home[0], teamName: home[1], scoreString: home[2], isHomeCompetitor: 1, logoUrl: "" },
    { teamId: away[0], teamName: away[1], scoreString: away[2], isHomeCompetitor: 0, logoUrl: "" },
  ],
});

const res: PlayerGamesResponse = {
  seasons: [
    {
      leagueId: "superettan-herr", seasonId: "2026-27", competitionId: 49176, teamIds: ["10"],
      fixtures: [
        fixture(1, "2026-11-22 16:00:00", [10, "Northtown", "80"], [20, "Southport", "75"]),
        fixture(2, "2026-12-05 16:00:00", [30, "Eastvale", "90"], [10, "Northtown", "70"]),
        fixture(3, "2026-11-29 16:00:00", [10, "Northtown", "60"], [40, "Westford", "62"]),
      ],
    },
  ],
  lines: {
    "1": { teamId: "10", number: "7", line: line({ pts: 14, oreb: 1, dreb: 3, ast: 3, stl: 2, blk: 1, fgm: 6, fga: 11, tpm: 1, tpa: 4, ftm: 1, fta: 2, min: 1530 }) },
    "2": { teamId: "10", number: "7", line: line({ pts: 14, ast: 1 }) },
    "3": { teamId: "10", number: "7", line: line({ min: 0, pts: 0 }) },
  },
};

const games = playerGames(res);
const sv = PLAYER_COPY.sv;
const en = PLAYER_COPY.en;

describe("gameShooting", () => {
  it("rounds minutes from seconds and writes made/attempted splits", () => {
    expect(gameShooting(res.lines["1"]!.line)).toEqual({ min: 26, fg: "6/11", three: "1/4", ft: "1/2" });
  });
  it("leaves out splits with no attempts and zero minutes", () => {
    expect(gameShooting(line({ min: 0 }))).toEqual({ min: null, fg: null, three: null, ft: null });
  });
});

describe("gameSmallLine", () => {
  it("lists at most three stats after the points, in the reader's language", () => {
    const g = games.find((x) => x.team.game.uuid === "1")!;
    expect(gameSmallLine(g, sv)).toBe("4 ret · 3 ass · 2 stl");
    expect(gameSmallLine(g, en)).toBe("4 reb · 3 ast · 2 stl");
  });
  it("says so when the player didn't play", () => {
    const g = games.find((x) => x.team.game.uuid === "3")!;
    expect(gameSmallLine(g, sv)).toBe(sv.didNotPlay);
  });
});

describe("pointsRecord and gamePoints", () => {
  it("is the season's most points; ties all carry it", () => {
    expect(pointsRecord(games)).toBe(14);
    expect(games.filter((g) => gamePoints(g) === 14)).toHaveLength(2);
  });
  it("is 0 with no played games", () => {
    expect(pointsRecord([])).toBe(0);
    expect(gamePoints(games.find((x) => x.team.game.uuid === "3")!)).toBeNull();
  });
});
