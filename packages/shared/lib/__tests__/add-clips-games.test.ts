import { describe, expect, it } from "vitest";
import {
  IN_PLAYLIST_MAX,
  MAX_BROWSER_GAMES,
  gameGroups,
  gamesWithPlayer,
  latestGames,
  orderForAdd,
  pickStart,
  playerCandidateGames,
  playerTeam,
  startGame,
  startGames,
  teamGames,
  toggleGame,
  type BrowserGame,
} from "../add-clips-games";
import type { PlayByPlayEvent, PlaylistItem } from "../../types/match";

function game(id: string, date: string, home: string, away: string, eventIds: number[] = []): BrowserGame {
  return {
    id,
    title: `${home} – ${away}`,
    date,
    homeTeam: { name: home, color: "#000" },
    awayTeam: { name: away, color: "#fff" },
    events: eventIds.map((eventId) => ({ eventId }) as PlayByPlayEvent),
  };
}

const clip = (matchId: string, eventId: number): PlaylistItem => ({ type: "clip", matchId, eventId });
const text = (id: string): PlaylistItem => ({ type: "text", id, text: "x", durationSeconds: 5 });

// Imported in this order (the app lists games by import, newest import first).
const AIK = game("aik", "2026-10-04", "AIK", "Djurgården", [1, 2, 3]);
const SOD = game("sod", "2026-10-18", "Södertälje", "Norrköping", [1, 2]);
const UME = game("ume", "2026-09-27", "Umeå", "Luleå", [5, 6]);
const BOR = game("bor", "2026-10-11", "Borås", "Jämtland");
const matches = [AIK, SOD, UME, BOR];

describe("startGame", () => {
  it("starts on the game last browsed for the playlist", () => {
    expect(startGame(matches, [clip("aik", 1)], "ume")).toEqual({ id: "ume", source: "remembered" });
  });

  it("starts on the game the coach came from, ahead of the remembered one, while it exists", () => {
    expect(startGame(matches, [clip("aik", 1)], "ume", "bor")).toEqual({ id: "bor", source: "preferred" });
    expect(startGame(matches, [clip("aik", 1)], "ume", "deleted")).toEqual({ id: "ume", source: "remembered" });
  });

  it("falls back to the game with the most clips in the playlist when the remembered one is gone", () => {
    const items = [clip("aik", 1), text("t"), clip("ume", 5), clip("ume", 6)];
    expect(startGame(matches, items, "deleted")).toEqual({ id: "ume", source: "most_clips" });
    expect(startGame(matches, items, null)).toEqual({ id: "ume", source: "most_clips" });
  });

  it("breaks a tie in clips by the later game", () => {
    expect(startGame(matches, [clip("aik", 1), clip("ume", 5)], null)).toEqual({ id: "aik", source: "most_clips" });
  });

  it("starts an empty playlist on the latest game played, not the latest imported", () => {
    expect(startGame(matches, [], null)).toEqual({ id: "sod", source: "newest" });
    // Clips from a game that is no longer listed count for nothing.
    expect(startGame(matches, [clip("gone", 1)], null)).toEqual({ id: "sod", source: "newest" });
  });

  it("has nothing to start on without games", () => {
    expect(startGame([], [clip("aik", 1)], "aik")).toEqual({ id: null, source: "newest" });
  });
});

describe("gameGroups", () => {
  it("puts the playlist's games first, most clips first, and every game below by date", () => {
    const items = [clip("aik", 1), clip("ume", 5), clip("ume", 6)];
    const { inPlaylist, all } = gameGroups(matches, items, "");
    expect(inPlaylist.map((g) => [g.match.id, g.clips])).toEqual([
      ["ume", 2],
      ["aik", 1],
    ]);
    expect(all.map((m) => m.id)).toEqual(["sod", "bor", "aik", "ume"]);
  });

  it("keeps the top group short", () => {
    const many = Array.from({ length: IN_PLAYLIST_MAX + 2 }, (_, i) => game(`g${i}`, `2026-10-${10 + i}`, `Home ${i}`, `Away ${i}`));
    const items = many.map((m) => clip(m.id, 1));
    expect(gameGroups(many, items, "").inPlaylist).toHaveLength(IN_PLAYLIST_MAX);
  });

  it("finds games by any word of the title or the teams, without minding case or accents", () => {
    expect(gameGroups(matches, [], "sodertalje").all.map((m) => m.id)).toEqual(["sod"]);
    expect(gameGroups(matches, [], "LULEA ume").all.map((m) => m.id)).toEqual(["ume"]);
    expect(gameGroups(matches, [clip("aik", 1)], "jamt").inPlaylist).toEqual([]);
    expect(gameGroups(matches, [], "zzz").all).toEqual([]);
  });
});

describe("orderForAdd", () => {
  it("adds the ticked clips in game order, whatever order they were ticked in", () => {
    expect(orderForAdd(["sod:2", "aik:3", "sod:1", "aik:1"], matches)).toEqual([
      { type: "clip", matchId: "aik", eventId: 1 },
      { type: "clip", matchId: "aik", eventId: 3 },
      { type: "clip", matchId: "sod", eventId: 1 },
      { type: "clip", matchId: "sod", eventId: 2 },
    ]);
  });

  it("drops what isn't a play of a listed game", () => {
    expect(orderForAdd(["aik:9", "gone:1", "nonsense", "ume:6"], matches)).toEqual([{ type: "clip", matchId: "ume", eventId: 6 }]);
  });

  it("adds the coach's own clips among their game's plays, after the play each ends with", () => {
    const own = "0b6f1a52-3c3a-4d55-9a1f-2f8c1d3e4a5b";
    const gone = "9d1c0e77-1111-4c2b-8d4e-5f6a7b8c9d0e";
    expect(orderForAdd([`aik:c:${own}`, "aik:1", "aik:3", `aik:c:${gone}`], matches, [{ id: own, matchId: "aik", anchorEventId: 1 }])).toEqual([
      { type: "clip", matchId: "aik", eventId: 1 },
      { type: "custom", matchId: "aik", clipId: own },
      { type: "clip", matchId: "aik", eventId: 3 },
    ]);
  });
});

describe("startGames", () => {
  it("starts on every remembered game that still exists, in the remembered order", () => {
    expect(startGames(matches, [], ["ume", "gone", "aik"])).toEqual({ ids: ["ume", "aik"], source: "remembered" });
  });
  it("starts on the game the coach came from alone", () => {
    expect(startGames(matches, [], ["ume"], "bor")).toEqual({ ids: ["bor"], source: "preferred" });
  });
  it("falls back to startGame's rules when none is left", () => {
    expect(startGames(matches, [clip("ume", 5)], ["gone"])).toEqual({ ids: ["ume"], source: "most_clips" });
    expect(startGames([], [], [])).toEqual({ ids: [], source: "newest" });
  });
});

describe("toggleGame", () => {
  it("adds and removes a game", () => {
    expect(toggleGame(["sod"], "aik")).toEqual(["sod", "aik"]);
    expect(toggleGame(["sod", "aik"], "sod")).toEqual(["aik"]);
  });
  it("never leaves no game, and stops at the cap", () => {
    expect(toggleGame(["sod"], "sod")).toEqual(["sod"]);
    const ten = Array.from({ length: MAX_BROWSER_GAMES }, (_, i) => `g${i}`);
    expect(toggleGame(ten, "one-more")).toEqual(ten);
  });
});

describe("latestGames and teamGames", () => {
  it("lists the latest games played, latest first", () => {
    expect(latestGames(matches)).toEqual(["sod", "bor", "aik", "ume"]);
    expect(latestGames(matches, 2)).toEqual(["sod", "bor"]);
  });
  it("lists a team's latest games, home or away, case and accents aside", () => {
    const more = [...matches, game("aik2", "2026-10-25", "Fryshuset", "AIK")];
    expect(teamGames(more, "aik")).toEqual(["aik2", "aik"]);
    expect(teamGames(more, "djurgarden")).toEqual(["aik"]);
    expect(teamGames(more, "Nobody")).toEqual([]);
  });
});

describe("playerTeam", () => {
  it("names the player's team in their latest game, from the game row", () => {
    const play = (playerId: number, teamNumber: number) => ({ eventId: 1, player: { playerId, pno: 8, firstName: "Al", familyName: "Ek", teamNumber } }) as PlayByPlayEvent;
    const a = { ...game("a", "2026-10-01", "AIK", "Fryshuset"), events: [play(8, 2)] };
    const b = { ...game("b", "2026-10-08", "Fryshuset", "Umeå"), events: [play(8, 1)] };
    expect(playerTeam([a, b], "id:8")).toBe("Fryshuset");
    expect(playerTeam([a, b], "id:99")).toBeNull();
  });
});

describe("gamesWithPlayer", () => {
  const by = (playerId: number, source?: "profixio") =>
    ({ eventId: playerId, player: { playerId, pno: 1, firstName: "Al", familyName: "Ek", teamNumber: 1, ...(source ? { source } : {}) } }) as PlayByPlayEvent;
  const sub = { eventId: 99 } as PlayByPlayEvent;
  it("lists the games whose plays have the player, latest first", () => {
    const plays = { aik: [by(8), sub], sod: [sub], ume: [by(8)], bor: [by(8), by(3)] };
    expect(gamesWithPlayer(matches, plays, "id:8")).toEqual(["bor", "aik", "ume"]);
    expect(gamesWithPlayer(matches, plays, "id:3")).toEqual(["bor"]);
  });
  it("finds none for a player in none of them, or games without plays read", () => {
    expect(gamesWithPlayer(matches, { aik: [by(3)] }, "id:8")).toEqual([]);
    expect(gamesWithPlayer(matches, {}, "id:8")).toEqual([]);
  });
  it("tells a Profixio player apart from a league one with the same number", () => {
    const plays = { aik: [by(8, "profixio")], sod: [by(8)] };
    expect(gamesWithPlayer(matches, plays, "px:8")).toEqual(["aik"]);
    expect(gamesWithPlayer(matches, plays, "id:8")).toEqual(["sod"]);
  });
  it("keeps the latest at most max", () => {
    const many = Array.from({ length: MAX_BROWSER_GAMES + 3 }, (_, i) => game(`g${i}`, `2026-10-${String(i + 1).padStart(2, "0")}`, "A", "B"));
    const plays = Object.fromEntries(many.map((m) => [m.id, [by(8)]]));
    const got = gamesWithPlayer(many, plays, "id:8");
    expect(got).toHaveLength(MAX_BROWSER_GAMES);
    expect(got[0]).toBe(`g${MAX_BROWSER_GAMES + 2}`);
    expect(gamesWithPlayer(many, plays, "id:8", 2)).toEqual(["g12", "g11"]);
  });
});

describe("playerCandidateGames", () => {
  it("takes the player's team's games and the opponent's, latest first, once each", () => {
    const more = [...matches, game("aik2", "2026-10-25", "Fryshuset", "AIK")];
    expect(playerCandidateGames(more, "aik", ["aik", "ume"])).toEqual(["aik2", "aik", "ume"]);
  });
  it("works with only one of the two", () => {
    expect(playerCandidateGames(matches, "", ["ume", "sod"])).toEqual(["sod", "ume"]);
    expect(playerCandidateGames(matches, "Borås", [])).toEqual(["bor"]);
    expect(playerCandidateGames(matches, "Nobody", ["gone"])).toEqual([]);
  });
});

describe("pickStart", () => {
  const remembered = { gameIds: ["ume"], teams: ["Umeå"] };
  it("starts where the last round left the playlist, with its team, over a given start", () => {
    expect(pickStart(matches, [], remembered, null, { games: ["aik"], teams: ["AIK"] })).toEqual({ ids: ["ume"], source: "remembered", teams: ["Umeå"] });
  });
  it("starts on the given games when nothing was browsed, with the given teams", () => {
    expect(pickStart(matches, [], null, null, { games: ["aik", "gone"], teams: ["AIK"] })).toEqual({ ids: ["aik"], source: "given", teams: ["AIK"] });
  });
  it("lets a firm start (a player's games) win over the last round", () => {
    expect(pickStart(matches, [], remembered, null, { games: ["sod", "aik"], teams: [], firm: true })).toEqual({ ids: ["sod", "aik"], source: "given", teams: [] });
  });
  it("still starts on the game the coach came from", () => {
    expect(pickStart(matches, [], remembered, "bor", { games: ["sod"], teams: [], firm: true })).toEqual({ ids: ["bor"], source: "preferred", teams: [] });
  });
  it("falls back when a firm start's games are gone", () => {
    expect(pickStart(matches, [], remembered, null, { games: ["gone"], teams: [], firm: true })).toEqual({ ids: ["ume"], source: "remembered", teams: ["Umeå"] });
  });
});
