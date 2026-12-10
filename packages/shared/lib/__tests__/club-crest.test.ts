import { describe, expect, it } from "vitest";
import { clubCrestCandidates, clubNameCore, findClubCrest, normalizeClubName, searchClubCrests } from "../club-crest";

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

describe("clubCrestCandidates", () => {
  const cat = [
    { name: "Sollentuna Basket", clubName: "Sollentuna Basketklubb", leagueName: "Superettan Herr", logoUrl: "sollentuna.png" },
    { name: "Sollentuna Basket Dam", clubName: "Sollentuna Basketklubb", leagueName: "Basketettan Dam", logoUrl: "sollentuna.png" },
    { name: "Fryshuset Basket", clubName: "Fryshuset Basketklubb", leagueName: "SBL Herr", logoUrl: "fryshuset.png" },
    { name: "Fryshuset", clubName: null, leagueName: "Basketettan Herr", logoUrl: "fryshuset-other.png" },
  ];

  it("members' picks come first and decide alone when they agree", () => {
    const picked = [{ name: "Fryshuset Basket", clubName: "Fryshuset Basketklubb", leagueName: "SBL Herr", logoUrl: "fryshuset.png", picks: 3 }];
    const r = clubCrestCandidates("Sollentuna BK", { picked, catalog: cat });
    expect(r.confident).toBe("fryshuset.png");
    expect(r.candidates.map((c) => c.url)).toEqual(["fryshuset.png", "sollentuna.png"]);
    expect(r.candidates[0]).toMatchObject({ source: "members", picks: 3, label: "Fryshuset Basketklubb" });
  });

  it("one member's pick alone is a suggestion, not a choice", () => {
    const picked = [{ name: "Fryshuset Basket", clubName: "Fryshuset Basketklubb", leagueName: "SBL Herr", logoUrl: "fryshuset.png", picks: 1 }];
    expect(clubCrestCandidates("Norrvik Basket", { picked, catalog: cat }).confident).toBeNull();
    expect(clubCrestCandidates("Fryshuset Basketklubb", { picked, catalog: cat }).confident).toBe("fryshuset.png");
  });

  it("members who disagree leave it to the admin", () => {
    const picked = [
      { name: "A", clubName: null, leagueName: "L", logoUrl: "a.png", picks: 2 },
      { name: "B", clubName: null, leagueName: "L", logoUrl: "b.png", picks: 1 },
    ];
    expect(clubCrestCandidates("X", { picked, catalog: cat }).confident).toBeNull();
  });

  it("an exact name gathers the club's leagues under one crest", () => {
    const r = clubCrestCandidates("Sollentuna Basketklubb", { catalog: cat });
    expect(r.confident).toBe("sollentuna.png");
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0]!.leagues).toEqual(["Superettan Herr", "Basketettan Dam"]);
  });

  it("an exact name wins, and the near matches are still offered", () => {
    const r = clubCrestCandidates("Fryshuset", { catalog: cat });
    expect(r.confident).toBe("fryshuset-other.png");
    expect(r.candidates.map((c) => c.url).sort()).toEqual(["fryshuset-other.png", "fryshuset.png"]);
  });

  it("two crests for one exact name are offered, never chosen", () => {
    const twins = [...cat, { name: "Fryshuset", clubName: null, leagueName: "U19", logoUrl: "fryshuset-u19.png" }];
    expect(clubCrestCandidates("Fryshuset", { catalog: twins }).confident).toBeNull();
  });

  it("one club's teams are one crest, whatever URLs the league gives them", () => {
    const club = [
      { name: "Södertälje Kings", clubName: "Södertälje Basketbollklubb", leagueName: "SBL Herr", logoUrl: "k1.png" },
      { name: "Södertälje BBK", clubName: "Södertälje Basketbollklubb", leagueName: "SBL Dam", logoUrl: "k2.png" },
      { name: "Södertälje BBK", clubName: "Södertälje Basketbollklubb", leagueName: "Basketettan Dam", logoUrl: "k3.png" },
    ];
    const r = clubCrestCandidates("Södertälje BBK", { catalog: club });
    expect(r.confident).toBe("k2.png");
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0]!.leagues).toEqual(["SBL Dam", "Basketettan Dam", "SBL Herr"]);
    expect(searchClubCrests("södertälje", club)).toHaveLength(1);
  });

  it("nothing for a name that matches nothing", () => {
    expect(clubCrestCandidates("Okänd klubb", { catalog: cat })).toEqual({ candidates: [], confident: null });
  });
});

describe("searchClubCrests", () => {
  const cat = [
    { name: "Sollentuna Basket", clubName: "Sollentuna Basketklubb", leagueName: "Superettan Herr", logoUrl: "s.png" },
    { name: "Sollentuna Basket Dam", clubName: "Sollentuna Basketklubb", leagueName: "Basketettan Dam", logoUrl: "s.png" },
    { name: "Södertälje Kings", clubName: "Södertälje BBK", leagueName: "SBL Herr", logoUrl: "k.png" },
    { name: "No Crest", clubName: null, leagueName: "L", logoUrl: null },
  ];
  it("one hit per crest, every word must match", () => {
    expect(searchClubCrests("sollen", cat).map((c) => c.url)).toEqual(["s.png"]);
    expect(searchClubCrests("södertälje kings", cat).map((c) => c.label)).toEqual(["Södertälje BBK"]);
    expect(searchClubCrests("crest", cat)).toEqual([]);
    expect(searchClubCrests("  ", cat)).toEqual([]);
  });
});
