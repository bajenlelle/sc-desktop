import { describe, expect, it } from "vitest";
import { EMPTY_PLAY_FILTERS } from "../play-filters";
import { SHOT_ZONES } from "../game-shots";
import { flipPick, keyStatOf, pickKeys, playability, nextPlayable, previousPlayable, teamLibraryGames, teamPlayRows, teamVideo, type GamePlays, type TeamPlayRow } from "../team-video";
import { ev, row, tgame, who } from "./helpers/plays";

describe("teamLibraryGames", () => {
  it("keeps played games in the library, newest first, with the team's side", () => {
    const rows = [
      row({ matchId: 1, at: "2026-11-01T18:00:00Z", home: true }),
      row({ matchId: 2, at: "2026-11-08T18:00:00Z", home: false }),
      row({ matchId: 3, at: "2026-11-15T18:00:00Z", home: true, status: "upcoming" }),
      row({ matchId: 4, at: "2026-11-02T18:00:00Z" }),
    ];
    const got = teamLibraryGames(rows, new Map([[1, "g1"], [2, "g2"], [3, "g3"]]));
    expect(got.map((g) => [g.gameId, g.side])).toEqual([["g2", 2], ["g1", 1]]);
    expect(got[0]).toMatchObject({ leagueMatchId: 2, home: false, opponentName: "Beta", result: "W" });
  });

  it("finals count as well as the regular season", () => {
    const got = teamLibraryGames([row({ matchId: 5, regular: false })], new Map([[5, "g5"]]));
    expect(got.map((g) => g.gameId)).toEqual(["g5"]);
  });
});

const away: GamePlays = {
  game: tgame({ gameId: "g1", side: 2 }),
  events: [ev(1, "turnover", 2), ev(2, "turnover", 1), ev(3, "turnover", 2)],
};

describe("pickKeys", () => {
  it("turnovers with and without the ball", () => {
    expect(pickKeys({ kind: "stat", stat: "tov", side: "with" }, "with", [away])).toEqual(["g1:1", "g1:3"]);
    expect(pickKeys({ kind: "stat", stat: "tov", side: "without" }, "without", [away])).toEqual(["g1:2"]);
  });

  it("team rows count on their side", () => {
    const g: GamePlays = {
      game: tgame({ gameId: "g1", side: 1 }),
      events: [ev(1, "turnover", 1, { player: null }), ev(2, "rebound", 1, { player: null, subType: "offensive" })],
    };
    expect(pickKeys({ kind: "stat", stat: "tov", side: "with" }, "with", [g])).toEqual(["g1:1"]);
    expect(pickKeys({ kind: "stat", stat: "oreb", side: "with" }, "with", [g])).toEqual(["g1:2"]);
  });

  it("threes are every attempt, made or missed", () => {
    const g: GamePlays = {
      game: tgame({ gameId: "g1", side: 1 }),
      events: [ev(1, "3pt", 1), ev(2, "3pt", 1, { isSuccessful: 0 }), ev(3, "2pt", 1), ev(4, "3pt", 2)],
    };
    expect(pickKeys({ kind: "stat", stat: "threes", side: "with" }, "with", [g])).toEqual(["g1:1", "g1:2"]);
  });

  it("a shot zone and a player's plays", () => {
    const g: GamePlays = {
      game: tgame({ gameId: "g1", side: 1 }),
      events: [
        ev(1, "2pt", 1, { x: 6, y: 50, player: who(7, 1) }),
        ev(2, "2pt", 1, { x: 20, y: 50, player: who(8, 1) }),
        ev(3, "turnover", 1, { player: who(7, 1) }),
        ev(4, "2pt", 2, { x: 6, y: 50, player: who(9, 2) }),
      ],
    };
    expect(pickKeys({ kind: "zone", zone: "rim" }, "with", [g])).toEqual(["g1:1"]);
    expect(pickKeys({ kind: "zone", zone: "mid" }, "with", [g])).toEqual(["g1:2"]);
    expect(pickKeys({ kind: "player", personId: 7, name: "P" }, "with", [g])).toEqual(["g1:1", "g1:3"]);
  });

  it("a zone or a player gives nothing without the ball", () => {
    expect(pickKeys({ kind: "zone", zone: "rim" }, "without", [away])).toEqual([]);
    expect(pickKeys({ kind: "player", personId: 102, name: "Away" }, "without", [away])).toEqual([]);
  });

  it("null is every play on that side, bookkeeping left out", () => {
    const g: GamePlays = {
      game: tgame({ gameId: "g1", side: 1 }),
      events: [ev(1, "2pt", 1), ev(2, "rebound", 1, { player: null, subType: "offensivedeadball" }), ev(3, "foul", 2), ev(4, "steal", 1)],
    };
    expect(pickKeys(null, "with", [g])).toEqual(["g1:1", "g1:4"]);
    expect(pickKeys(null, "without", [g])).toEqual(["g1:3"]);
  });

  it("a pick that matches nothing gives []", () => {
    expect(pickKeys({ kind: "player", personId: 999, name: "Gone" }, "with", [away])).toEqual([]);
    expect(pickKeys({ kind: "stat", stat: "oreb", side: "with" }, "with", [])).toEqual([]);
  });

  it("keys run game by game in the order given", () => {
    const second: GamePlays = { game: tgame({ gameId: "g2", side: 1 }), events: [ev(5, "turnover", 1)] };
    expect(pickKeys({ kind: "stat", stat: "tov", side: "with" }, "with", [away, second])).toEqual(["g1:1", "g1:3", "g2:5"]);
  });
});

describe("pickKeys: a five", () => {
  const FIVE = [5, 4, 3, 2, 1];
  const OTHER = [1, 2, 3, 4, 6];
  const OPP = [11, 12, 13, 14, 15];
  // The team is away: its five is the away five.
  const g: GamePlays = {
    game: tgame({ gameId: "g1", side: 2 }),
    events: [
      ev(1, "2pt", 2, { onCourtAway: [1, 2, 3, 4, 5], onCourtHome: OPP }),
      ev(2, "2pt", 1, { onCourtAway: [1, 2, 3, 4, 5], onCourtHome: OPP }),
      ev(3, "2pt", 2, { onCourtAway: OTHER, onCourtHome: OPP }),
      ev(4, "2pt", 2, { onCourtAway: null, onCourtHome: null }),
    ],
  };
  const pick = { kind: "lineup" as const, personIds: FIVE, name: "Lineup" };

  it("with the ball: the team's plays while the five was on, in any listed order", () => {
    expect(pickKeys(pick, "with", [g])).toEqual(["g1:1"]);
  });

  it("without the ball: the opponents' plays against it", () => {
    expect(pickKeys(pick, "without", [g])).toEqual(["g1:2"]);
  });

  it("stays picked when the side flips", () => {
    expect(flipPick(pick, "without")).toBe(pick);
  });
});

describe("flipPick", () => {
  it("swaps a stat to the other side and clears a zone or a player", () => {
    expect(flipPick({ kind: "stat", stat: "tov", side: "with" }, "without")).toEqual({ kind: "stat", stat: "tov", side: "without" });
    expect(flipPick({ kind: "zone", zone: "mid" }, "without")).toBeNull();
    expect(flipPick({ kind: "player", personId: 7, name: "Lind" }, "without")).toBeNull();
    expect(flipPick(null, "with")).toBeNull();
  });
});

describe("keyStatOf", () => {
  it("maps the keys with plays and leaves the rest", () => {
    expect(keyStatOf("allowed", "tovRate")).toEqual({ stat: "tov", side: "without" });
    expect(keyStatOf("own", "threeRate")).toEqual({ stat: "threes", side: "with" });
    expect(keyStatOf("own", "orebPct")).toEqual({ stat: "oreb", side: "with" });
    expect(keyStatOf("own", "ppp")).toBeNull();
    expect(keyStatOf("allowed", "ppp")).toBeNull();
    expect(keyStatOf("own", "pace")).toBeNull();
  });
});

describe("playability", () => {
  it("sync first, then the video", () => {
    expect(playability({ videoUrl: "/v.mp4", syncPoint: null }, "ok")).toBe("sync");
    expect(playability({ videoUrl: "/v.mp4", syncPoint: {} }, "missing")).toBe("video");
    expect(playability({ videoUrl: "/v.mp4", syncPoint: {} }, "unreadable")).toBe("video");
    expect(playability({ videoUrl: null, syncPoint: {} }, undefined)).toBe("video");
    expect(playability({ videoUrl: "/v.mp4", syncPoint: {} }, undefined)).toBe("ok");
  });
});

const GAMES: GamePlays[] = [
  {
    game: tgame({ gameId: "g1", side: 1 }),
    events: [
      ev(1, "3pt", 1, { x: 30, y: 10, player: who(7, 1) }),
      ev(2, "3pt", 1, { x: 30, y: 90, isSuccessful: 0, player: who(7, 1) }),
      ev(3, "2pt", 1, { x: 6, y: 50, player: who(8, 1) }),
      ev(4, "rebound", 1, { subType: "offensive", player: who(8, 1) }),
      ev(5, "turnover", 1, { player: null }),
      ev(6, "turnover", 2),
      ev(7, "3pt", 2, { x: 30, y: 10 }),
      ev(8, "rebound", 2, { subType: "offensive" }),
      ev(9, "rebound", 1, { player: null, subType: "offensivedeadball" }),
    ],
  },
  {
    game: tgame({ gameId: "g2", side: 2, at: "2026-11-08T18:00:00Z" }),
    events: [ev(1, "turnover", 2, { player: who(7, 2) }), ev(2, "2pt", 2, { x: 20, y: 50 }), ev(3, "turnover", 1), ev(4, "3pt", 1, { isSuccessful: 0, x: 30, y: 10 })],
  },
];

describe("teamVideo", () => {
  it("every count equals the plays its pick opens", () => {
    const v = teamVideo(GAMES);
    expect(v.games).toBe(2);
    for (const side of ["with", "without"] as const)
      for (const stat of ["threes", "oreb", "tov"] as const)
        expect(v.stats[side][stat].count).toBe(pickKeys({ kind: "stat", stat, side }, side, GAMES).length);
    expect(v.all.with).toBe(pickKeys(null, "with", GAMES).length);
    expect(v.all.without).toBe(pickKeys(null, "without", GAMES).length);
    for (const zone of SHOT_ZONES) expect(v.shots.zones[zone].attempts).toBe(pickKeys({ kind: "zone", zone }, "with", GAMES).length);
    expect(v.shots.dots.map((d) => d.key)).toEqual(["g1:1", "g1:2", "g1:3", "g2:2"]);
  });

  it("threes carry their makes", () => {
    expect(teamVideo(GAMES).stats.with.threes).toEqual({ count: 2, made: 1 });
    expect(teamVideo(GAMES).stats.without.threes).toEqual({ count: 2, made: 1 });
    expect(teamVideo(GAMES).shots.zones.three).toEqual({ made: 1, attempts: 2 });
  });

  it("zero counts are zero, not missing", () => {
    const empty: GamePlays = { game: tgame(), events: [] };
    expect(teamVideo([empty]).stats.with.oreb).toEqual({ count: 0, made: null });
    expect(teamVideo([empty]).stats.with.threes).toEqual({ count: 0, made: 0 });
    expect(teamVideo([]).games).toBe(0);
  });

  it("shots leave out games without positions and say how many", () => {
    const withPositions: GamePlays = { game: tgame({ gameId: "a" }), events: [ev(1, "2pt", 1, { x: 6, y: 50 })] };
    const withoutPositions: GamePlays = { game: tgame({ gameId: "b" }), events: [ev(1, "3pt", 1), ev(2, "2pt", 1)] };
    const v = teamVideo([withPositions, withoutPositions]);
    expect(v.shots).toMatchObject({ games: 1, withoutPositions: 1 });
    expect(v.shots.zones.three.attempts).toBe(0);
    expect(v.shots.zones.rim).toEqual({ made: 1, attempts: 1 });
  });

  it("a player in some games only", () => {
    const v = teamVideo(GAMES);
    expect(v.players.get(7)).toEqual({ games: 2, plays: 3 });
    expect(v.players.get(8)).toEqual({ games: 1, plays: 2 });
  });
});

const older: GamePlays = { game: tgame({ gameId: "old", at: "2026-11-01T18:00:00Z", leagueMatchId: 1 }), events: [ev(1, "turnover", 1), ev(2, "foul", 2)] };
const newer: GamePlays = {
  game: tgame({ gameId: "new", at: "2026-11-08T18:00:00Z", leagueMatchId: 2 }),
  // Stored out of order: the list puts them in game order.
  events: [ev(2, "2pt", 1), ev(1, "turnover", 1), ev(3, "steal", 2), ev(4, "rebound", 1, { player: null, subType: "offensivedeadball" })],
};
const shape = (rows: TeamPlayRow[]) => rows.map((r) => (r.kind === "game" ? `# ${r.game.gameId} ${r.plays}` : r.key));

describe("teamPlayRows", () => {
  it("newest game first, each game in game order, a header per game", () => {
    expect(shape(teamPlayRows([older, newer], "with", null, EMPTY_PLAY_FILTERS))).toEqual(["# new 2", "new:1", "new:2", "# old 1", "old:1"]);
  });

  it("only the side asked for", () => {
    expect(shape(teamPlayRows([older, newer], "without", null, EMPTY_PLAY_FILTERS))).toEqual(["# new 1", "new:3", "# old 1", "old:2"]);
  });

  it("all: both teams' plays and the team rows, as Add clips lists a game", () => {
    expect(shape(teamPlayRows([older, newer], "all", null, EMPTY_PLAY_FILTERS))).toEqual(["# new 3", "new:1", "new:2", "new:3", "# old 2", "old:1", "old:2"]);
  });

  it("quarters and moments narrow too, a moment through momentsOf", () => {
    const q2 = { ...EMPTY_PLAY_FILTERS, periods: new Set([2]) };
    const periodOf = (k: string) => teamPlayRows([older, newer], "all", null, EMPTY_PLAY_FILTERS).find((r) => r.kind === "play" && r.key === k);
    const inQ2 = shape(teamPlayRows([older, newer], "all", null, q2)).filter((k) => !k.startsWith("#"));
    expect(inQ2.every((k) => (periodOf(k) as { event: { period: number } }).event.period === 2)).toBe(true);
    const clutch = { ...EMPTY_PLAY_FILTERS, moment: "clutch" as const };
    const momentsOf = (gameId: string, eventId: number) => (gameId === "new" && eventId === 2 ? new Set(["clutch" as const]) : undefined);
    expect(shape(teamPlayRows([older, newer], "all", null, clutch, undefined, momentsOf))).toEqual(["# new 1", "new:2"]);
    expect(teamPlayRows([older, newer], "all", null, clutch)).toEqual([]);
  });

  it("a pick narrows, and a game left with nothing has no header", () => {
    expect(shape(teamPlayRows([older, newer], "with", new Set(["new:2"]), EMPTY_PLAY_FILTERS))).toEqual(["# new 1", "new:2"]);
  });

  it("a pick that matches nothing lists nothing", () => {
    expect(teamPlayRows([older, newer], "with", new Set(), EMPTY_PLAY_FILTERS)).toEqual([]);
  });

  it("filters and labels narrow within the pick", () => {
    const types = { ...EMPTY_PLAY_FILTERS, types: new Set(["turnover"]) };
    expect(shape(teamPlayRows([older, newer], "with", null, types))).toEqual(["# new 1", "new:1", "# old 1", "old:1"]);
    const labelled = { ...EMPTY_PLAY_FILTERS, labels: new Set(["L"]) };
    const labelsOf = (key: string) => (key === "old:1" ? new Set(["L"]) : undefined);
    expect(shape(teamPlayRows([older, newer], "with", null, labelled, labelsOf))).toEqual(["# old 1", "old:1"]);
  });

  it("25 games stay newest first", () => {
    const games = Array.from({ length: 25 }, (_, i): GamePlays => ({
      game: tgame({ gameId: `g${i}`, leagueMatchId: i, at: `2026-10-${String(i + 1).padStart(2, "0")}T18:00:00Z` }),
      events: [ev(1, "turnover", 1)],
    }));
    const shuffled = [...games].sort((a, b) => (a.game.leagueMatchId * 7) % 25 - (b.game.leagueMatchId * 7) % 25);
    const heads = teamPlayRows(shuffled, "with", null, EMPTY_PLAY_FILTERS).flatMap((r) => (r.kind === "game" ? [r.game.at] : []));
    expect(heads).toHaveLength(25);
    expect(heads).toEqual([...heads].sort().reverse());
  });
});

describe("nextPlayable", () => {
  const a: GamePlays = { game: tgame({ gameId: "a", at: "2026-11-03T18:00:00Z" }), events: [ev(1, "2pt", 1), ev(2, "2pt", 1)] };
  const b: GamePlays = { game: tgame({ gameId: "b", at: "2026-11-02T18:00:00Z" }), events: [ev(1, "2pt", 1)] };
  const c: GamePlays = { game: tgame({ gameId: "c", at: "2026-11-01T18:00:00Z" }), events: [ev(1, "2pt", 1), ev(2, "2pt", 1)] };
  const rows = teamPlayRows([a, b, c], "with", null, EMPTY_PLAY_FILTERS);
  const ok = (id: string) => id !== "b";

  it("skips the plays of a game that can't play, and stops at the end", () => {
    expect(nextPlayable(rows, "a:1", ok)).toBe("a:2");
    expect(nextPlayable(rows, "a:2", ok)).toBe("c:1");
    expect(nextPlayable(rows, "c:2", ok)).toBeNull();
    expect(nextPlayable(rows, null, ok)).toBe("a:1");
    expect(nextPlayable(rows, null, () => false)).toBeNull();
  });

  it("goes back the same way", () => {
    expect(previousPlayable(rows, "c:1", ok)).toBe("a:2");
    expect(previousPlayable(rows, "a:1", ok)).toBeNull();
  });

  it("a key no longer listed starts from the top", () => {
    expect(nextPlayable(rows, "gone:1", ok)).toBe("a:1");
  });
});

describe("teamPlayRows with the coach's own clips", () => {
  const A = "0b6f1a52-3c3a-4d55-9a1f-2f8c1d3e4a5b";
  const B = "9d1c0e77-1111-4c2b-8d4e-5f6a7b8c9d0e";
  const own = (id: string, anchor: number, team: 1 | 2 | null) => ({
    kind: "custom" as const,
    key: `new:c:${id}`,
    start: 0,
    end: 10,
    period: 1,
    clip: {
      id, userId: "u", orgId: "o", matchId: "new", start: 0, end: 10, anchorEventId: anchor, anchorAt: 1, anchorIsKey: false, edgesSet: false, name: null,
      players: team ? [{ teamNumber: team, playerId: 9, pno: 4, name: "X" }] : [],
      createdAt: "", updatedAt: "",
    },
  });
  const customsOf = (gameId: string) => (gameId === "new" ? [own(A, 2, null), own(B, 3, 2)] : []);

  it("lists each clip just after the play it ends with, on the side of who is in it (anyone's when no one is named)", () => {
    expect(shape(teamPlayRows([older, newer], "with", null, EMPTY_PLAY_FILTERS, undefined, undefined, customsOf))).toEqual([
      "# new 3", "new:1", "new:2", `new:c:${A}`, "# old 1", "old:1",
    ]);
    expect(shape(teamPlayRows([older, newer], "without", null, EMPTY_PLAY_FILTERS, undefined, undefined, customsOf))).toEqual([
      "# new 3", `new:c:${A}`, "new:3", `new:c:${B}`, "# old 1", "old:2",
    ]);
  });

  it("leaves clips out among picked plays and under a play's own filters, and steps through them", () => {
    expect(shape(teamPlayRows([newer], "all", new Set(["new:1"]), EMPTY_PLAY_FILTERS, undefined, undefined, customsOf))).toEqual(["# new 1", "new:1"]);
    expect(shape(teamPlayRows([newer], "all", null, { ...EMPTY_PLAY_FILTERS, types: new Set(["2pt"]) }, undefined, undefined, customsOf)).some((k) => k.includes(":c:"))).toBe(false);
    const rows = teamPlayRows([newer], "with", null, EMPTY_PLAY_FILTERS, undefined, undefined, customsOf);
    expect(nextPlayable(rows, "new:2", () => true)).toBe(`new:c:${A}`);
    expect(previousPlayable(rows, `new:c:${A}`, () => true)).toBe("new:2");
  });
});
