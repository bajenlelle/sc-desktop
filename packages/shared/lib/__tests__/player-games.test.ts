import { describe, expect, it } from "vitest";
import {
  didNotPlay,
  doubleDoubles,
  formBars,
  latestNumber,
  mainSeason,
  record,
  seasonBest,
  lineHighlights,
  playerAverages,
  playerGames,
  recentForm,
  seasonHighs,
  type PlayerGamesResponse,
} from "../player-games";
import type { GeniusFixture } from "../genius";
import type { GameLine } from "../stat-lines";

const line = (over: Partial<GameLine>): GameLine => ({
  min: 1200,
  pts: 0,
  fgm: 0,
  fga: 0,
  tpm: 0,
  tpa: 0,
  ftm: 0,
  fta: 0,
  oreb: 0,
  dreb: 0,
  ast: 0,
  stl: 0,
  blk: 0,
  tov: 0,
  pf: 0,
  pm: 0,
  ...over,
});

const fixture = (matchId: number, time: string, home: [number, string, string], away: [number, string, string]): GeniusFixture => ({
  matchId,
  matchTimeUTC: time,
  matchStatus: "COMPLETE",
  matchType: "REGULAR",
  statsSource: "",
  venueName: "",
  competitors: [
    { teamId: home[0], teamName: home[1], scoreString: home[2], isHomeCompetitor: 1, logoUrl: "" },
    { teamId: away[0], teamName: away[1], scoreString: away[2], isHomeCompetitor: 0, logoUrl: "" },
  ],
});

const res: PlayerGamesResponse = {
  seasons: [
    {
      leagueId: "superettan-herr",
      seasonId: "2026-27",
      competitionId: 49176,
      teamIds: ["10"],
      fixtures: [
        fixture(1, "2026-11-22 16:00:00", [10, "Northtown", "80"], [20, "Southport", "75"]),
        fixture(2, "2026-12-05 16:00:00", [30, "Eastvale", "90"], [10, "Northtown", "70"]),
        fixture(3, "2026-11-29 16:00:00", [10, "Northtown", "60"], [40, "Westford", "62"]),
        fixture(4, "2026-11-15 16:00:00", [20, "Southport", "50"], [40, "Westford", "55"]),
        fixture(5, "2026-11-08 16:00:00", [10, "Northtown", "66"], [30, "Eastvale", "61"]),
      ],
    },
  ],
  lines: {
    "1": { teamId: "10", number: "7", line: line({ pts: 14, oreb: 1, dreb: 3, ast: 3, stl: 2 }) },
    "2": { teamId: "10", number: "7", line: line({ pts: 8, ast: 1 }) },
    "3": { teamId: "10", number: "7", line: line({ min: 0, pts: 0 }) },
    "5": null,
  },
};

describe("playerGames", () => {
  const games = playerGames(res);

  it("keeps only the player's team's games, newest first", () => {
    expect(games.map((g) => g.team.game.uuid)).toEqual(["2", "3", "1", "5"]);
  });

  it("reads each game from the team's side", () => {
    expect(games[0].team).toMatchObject({ isHome: false, ours: 70, theirs: 90, result: "L" });
    expect(games[0].team.opponent.name).toBe("Eastvale");
  });

  it("marks played, did-not-play, absent and unreadable games", () => {
    expect(games.map((g) => g.status)).toEqual(["played", "dnp", "played", "dnp"]);
    const unread = playerGames({ ...res, lines: { "1": res.lines["1"] } });
    expect(unread.filter((g) => g.status === "unknown").map((g) => g.team.game.uuid)).toEqual(["2", "3", "5"]);
  });

  it("carries the line only for games played", () => {
    expect(games[0].line?.pts).toBe(8);
    expect(games[1].line).toBeNull();
    expect(games[1].number).toBe("7");
  });
});

describe("didNotPlay", () => {
  it("is 0 minutes and no points", () => {
    expect(didNotPlay(line({ min: 0, pts: 0 }))).toBe(true);
    expect(didNotPlay(line({ min: null, pts: 0 }))).toBe(true);
    expect(didNotPlay(line({ min: 30, pts: 0 }))).toBe(false);
  });
});

describe("playerAverages", () => {
  it("averages the games played, to one decimal", () => {
    expect(playerAverages(playerGames(res))).toEqual({ gp: 2, ppg: 11, rpg: 2, apg: 2, spg: 1 });
  });

  it("is null with no games played", () => {
    expect(playerAverages([])).toBeNull();
  });
});

describe("lineHighlights", () => {
  it("starts with points and adds what the player recorded, in order", () => {
    expect(lineHighlights(line({ pts: 14, dreb: 4, ast: 3, stl: 2, blk: 1 }))).toEqual([
      { stat: "pts", value: 14 },
      { stat: "reb", value: 4 },
      { stat: "ast", value: 3 },
      { stat: "stl", value: 2 },
    ]);
  });

  it("shows points even when zero, and skips unknown stats", () => {
    expect(lineHighlights(line({ pts: 0, oreb: null, dreb: null, ast: null }))).toEqual([{ stat: "pts", value: 0 }]);
  });
});

describe("season shape", () => {
  const games = playerGames(res);

  it("finds the season best", () => {
    expect(seasonBest(games)?.team.game.uuid).toBe("1");
    expect(seasonBest([])).toBeNull();
  });

  it("draws the form oldest first, with misses as gaps and the best marked", () => {
    expect(formBars(games).map((b) => [b.id, b.pts, b.best])).toEqual([
      ["5", null, false],
      ["1", 14, true],
      ["3", null, false],
      ["2", 8, false],
    ]);
  });

  it("counts double-doubles", () => {
    expect(doubleDoubles(games)).toBe(0);
    const dd = playerGames({ ...res, lines: { ...res.lines, "2": { teamId: "10", number: "7", line: line({ pts: 12, dreb: 10 }) } } });
    expect(doubleDoubles(dd)).toBe(1);
  });

  it("reads the newest shirt number and the record", () => {
    expect(latestNumber(games)).toBe("7");
    expect(record(games)).toEqual({ wins: 1, losses: 1 });
  });

  it("picks the season with the most games read", () => {
    const other = { ...res.seasons[0], leagueId: "x", fixtures: res.seasons[0].fixtures.slice(3) };
    expect(mainSeason({ ...res, seasons: [other, res.seasons[0]] })?.leagueId).toBe("superettan-herr");
  });
});

describe("season highs and recent form", () => {
  const games = playerGames(res);

  it("finds the highs in points, rebounds and assists with their games", () => {
    expect(seasonHighs(games).map((h) => [h.stat, h.value, h.game.team.game.uuid])).toEqual([
      ["pts", 14, "1"],
      ["reb", 4, "1"],
      ["ast", 3, "1"],
    ]);
  });

  it("leaves out a stat never scored in, and keeps the newest on a tie", () => {
    const tie = playerGames({
      ...res,
      lines: {
        "1": { teamId: "10", number: "7", line: line({ pts: 8 }) },
        "2": { teamId: "10", number: "7", line: line({ pts: 8 }) },
      },
    });
    expect(seasonHighs(tie).map((h) => [h.stat, h.game.team.game.uuid])).toEqual([["pts", "2"]]);
    expect(seasonHighs([])).toEqual([]);
  });

  it("compares the newest games with the season once there are more games than the window", () => {
    expect(recentForm(games)).toBeNull();
    // Two games on court (newest: 8, then 14); a window of one.
    expect(recentForm(games, 1)).toEqual({ games: 1, ppg: 8, seasonPpg: 11, diff: -3 });
  });
});
