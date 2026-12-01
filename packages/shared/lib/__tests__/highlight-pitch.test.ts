import { describe, expect, it } from "vitest";
import { playCountCells, playCountContext, playCountLine, rosterCompetition, seasonStrip } from "../highlight-pitch";

describe("playCountLine", () => {
  it("lists every kind of play", () => {
    expect(playCountLine({ plays: 14, games: 3, baskets: 9, steals: 3, blocks: 2 })).toBe(
      "14 plays in 3 of your club's games: 9 baskets, 3 steals, 2 blocks.",
    );
  });

  it("leaves out kinds with none and uses the singular for one", () => {
    expect(playCountLine({ plays: 1, games: 1, baskets: 1, steals: 0, blocks: 0 })).toBe("1 play in 1 of your club's games: 1 basket.");
    expect(playCountLine({ plays: 3, games: 2, baskets: 0, steals: 1, blocks: 2 })).toBe(
      "3 plays in 2 of your club's games: 1 steal, 2 blocks.",
    );
  });

  it("says nothing when there is nothing to count", () => {
    expect(playCountLine(null)).toBeNull();
    expect(playCountLine({ plays: 0, games: 0, baskets: 0, steals: 0, blocks: 0 })).toBeNull();
  });
});

describe("playCountContext and playCountCells", () => {
  it("say how many plays in how many games, and each kind as a cell", () => {
    const c = { plays: 34, games: 5, baskets: 26, steals: 6, blocks: 2 };
    expect(playCountContext(c)).toBe("34 plays in 5 of your club's games");
    expect(playCountCells(c)).toEqual([
      { label: "Baskets", value: "26" },
      { label: "Steals", value: "6" },
      { label: "Blocks", value: "2" },
    ]);
  });

  it("leave out kinds with none, and give nothing without plays", () => {
    expect(playCountCells({ plays: 1, games: 1, baskets: 1, steals: 0, blocks: 0 })).toEqual([{ label: "Baskets", value: "1" }]);
    expect(playCountContext({ plays: 1, games: 1, baskets: 1, steals: 0, blocks: 0 })).toBe("1 play in 1 of your club's games");
    expect(playCountContext(null)).toBeNull();
    expect(playCountCells(null)).toEqual([]);
  });
});

describe("rosterCompetition and seasonStrip", () => {
  const leagues = [
    {
      id: "superettan-herr",
      name: "Superettan Herr",
      country: "SE",
      seasons: [
        { id: "2026-27", label: "2026/27", competitionId: 49176, stages: [] },
        { id: "2025-26", label: "2025/26", competitionId: 41000, stages: [] },
      ],
    },
    { id: "district", name: "District", country: "SE", provider: "profixio" as const, seasons: [{ id: "2026-27", label: "2026/27", provider: "profixio" as const, stages: [] }] },
  ];

  it("finds the Genius competition of a roster season, and nothing outside it", () => {
    expect(rosterCompetition(leagues, "superettan-herr", "2026-27")).toEqual({
      competitionId: 49176,
      leagueId: "superettan-herr",
      seasonId: "2026-27",
      label: "Superettan Herr 2026/27",
    });
    expect(rosterCompetition(leagues, "superettan-herr", "2019-20")).toBeNull();
    expect(rosterCompetition(leagues, "district", "2026-27")).toBeNull();
  });

  it("builds the season strip a scouting report shows", () => {
    const season = rosterCompetition(leagues, "superettan-herr", "2026-27")!;
    const strip = seasonStrip(
      season,
      { personId: "1692459", name: "Alex Berg", number: "78", teamName: "Fryshuset" },
      {
        personId: "1692459",
        name: "Alex Berg",
        stints: 1,
        line: { gp: 12, gs: 12, mpg: 31.2, ppg: 18.4, rpg: 11.3, orpg: 4.1, drpg: 7.2, apg: 3.5, spg: 1.8, bpg: 1.1, topg: 2.4, pfpg: 2.9, fgPct: 54.2, tpm: 6, tpa: 20, tpPct: 30, ftPct: 71.5, pmPg: 4.1 },
      },
    );
    expect(strip.context).toBe("Season averages · Superettan Herr 2026/27 · 12 games");
    expect(strip.cells[0]).toEqual({ label: "PTS", value: "18.4" });
    expect(strip.cells.length).toBeGreaterThan(1);
  });
});
