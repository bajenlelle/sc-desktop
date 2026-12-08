import { describe, expect, it } from "vitest";
import { clubNameCore, findClubCrest, normalizeClubName } from "../club-crest";

const team = (name: string, logoUrl: string | null, clubName: string | null = null) => ({ name, clubName, logoUrl });

const catalog = [
  team("Sollentuna Basket", "sollentuna.png", "Sollentuna Basketklubb"),
  team("Sollentuna Basket Dam", "sollentuna.png", "Sollentuna Basketklubb"),
  team("Fryshuset Basket", "fryshuset.png", "Fryshuset Basketklubb"),
  team("Fryshuset", "fryshuset-other.png", null),
  team("Djursholm Indians", null, "Djursholms Basket"),
];

describe("normalizeClubName / clubNameCore", () => {
  it("lowercases, strips punctuation and generic club words", () => {
    expect(normalizeClubName("  Sollentuna  Basket-Klubb ")).toBe("sollentuna basket klubb");
    expect(clubNameCore("Sollentuna Basketklubb")).toBe("sollentuna");
    expect(clubNameCore("Södertälje BBK")).toBe("södertälje");
  });
});

describe("findClubCrest", () => {
  it("the club's own logo wins", () => {
    expect(findClubCrest({ name: "Sollentuna", logoUrl: "own.png" }, { catalog })).toBe("own.png");
  });

  it("then the team the reader picked for the space", () => {
    expect(findClubCrest({ name: "Whatever", logoUrl: null }, { chosen: team("X", "x.png"), catalog })).toBe("x.png");
  });

  it("then the teams other members picked, when they agree", () => {
    expect(findClubCrest({ name: "Whatever", logoUrl: null }, { suggested: [team("A", "a.png"), team("B", "a.png")] })).toBe("a.png");
    expect(findClubCrest({ name: "Whatever", logoUrl: null }, { suggested: [team("A", "a.png"), team("B", "b.png")] })).toBeNull();
  });

  it("matches the catalogue by team or club name", () => {
    expect(findClubCrest({ name: "Sollentuna Basket", logoUrl: null }, { catalog })).toBe("sollentuna.png");
    expect(findClubCrest({ name: "sollentuna basketklubb", logoUrl: null }, { catalog })).toBe("sollentuna.png");
  });

  it("falls back to the name's core when the exact name finds nothing", () => {
    expect(findClubCrest({ name: "Sollentuna BK", logoUrl: null }, { catalog })).toBe("sollentuna.png");
  });

  it("never picks between two different crests", () => {
    expect(findClubCrest({ name: "Fryshuset BK", logoUrl: null }, { catalog })).toBeNull();
  });

  it("returns null for generic or short names and crestless matches", () => {
    expect(findClubCrest({ name: "Basketklubb", logoUrl: null }, { catalog })).toBeNull();
    expect(findClubCrest({ name: "Djursholm Indians", logoUrl: null }, { catalog })).toBeNull();
    expect(findClubCrest({ name: "Sollentuna", logoUrl: null }, { catalog: null })).toBeNull();
  });
});
