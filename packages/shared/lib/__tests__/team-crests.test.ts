import { describe, expect, it } from "vitest";
import { crestFor, crestLookup } from "../team-crests";

const team = (name: string, leagueId: string, logoUrl: string | null) => ({ name, clubName: null, leagueId, logoUrl });
const catalog = [
  team("Blackeberg Basket", "basketettan-herr", "https://cdn/blackeberg.png"),
  team("KFUM Umeå BSKT", "basketettan-herr", "https://cdn/umea.png"),
  team("Umeå BSKT Dam", "basketettan-dam", "https://cdn/umea-dam.png"),
  team("Fryshuset Basket", "superettan-herr", "https://cdn/fryshuset.png"),
  team("Fryshuset Basket", "basketettan-herr", "https://cdn/fryshuset.png"),
  team("Aros Basket", "basketettan-herr", null),
  team("Lidingö Basket", "superettan-herr", "https://cdn/lidingo-a.png"),
  team("Lidingö Basket", "basketettan-herr", "https://cdn/lidingo-b.png"),
];

describe("crestFor", () => {
  it("finds a team of the game's league by the name it was imported with", () => {
    expect(crestFor("KFUM Blackebergs IK", "basketettan-herr", catalog)).toBe("https://cdn/blackeberg.png");
    expect(crestFor("KFUM UMEÅ BSKT", "basketettan-herr", catalog)).toBe("https://cdn/umea.png");
  });

  it("takes another league's team only when every match wears the same crest", () => {
    expect(crestFor("Fryshuset Basket", "division-1", catalog)).toBe("https://cdn/fryshuset.png");
    // Two crests for the name, and none in the game's league: no guess.
    expect(crestFor("Lidingö Basket", "division-1", catalog)).toBeNull();
    // In its own league the league's crest wins.
    expect(crestFor("Lidingö Basket", "superettan-herr", catalog)).toBe("https://cdn/lidingo-a.png");
  });

  it("is null for a team without a crest, an unknown team, or no catalogue", () => {
    expect(crestFor("Aros Basket", "basketettan-herr", catalog)).toBeNull();
    expect(crestFor("Nobody IF", "basketettan-herr", catalog)).toBeNull();
    expect(crestFor("Blackeberg Basket", "basketettan-herr", null)).toBeNull();
  });

  it("remembers its answers", () => {
    const look = crestLookup(catalog);
    expect(look("KFUM Blackebergs IK", "basketettan-herr")).toBe("https://cdn/blackeberg.png");
    expect(look("KFUM Blackebergs IK", "basketettan-herr")).toBe("https://cdn/blackeberg.png");
  });
});
