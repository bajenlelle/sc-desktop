import { describe, expect, it } from "vitest";
import { playCountCells, playCountContext, playCountLine } from "../highlight-pitch";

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
