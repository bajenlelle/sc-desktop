import { describe, expect, it } from "vitest";
import { addSections, emptyDraft, parseReportDraft, setNote, setSectionNumber, setStats, type ReportDraft } from "../report-draft";
import type { ReportDraftRow } from "../scouting-report-list";
import type { StatsCardSpec } from "../stats-card";
import type { SeasonLine } from "../stat-lines";
import type { TeamKey, TeamKeys } from "../team-keys";
import type { TeamPlayerRow, WhoDoesWhat } from "../team-players";
import {
  duplicateGame,
  duplicateReportDraft,
  duplicateReportName,
  gameShirtNumbers,
  lastTeamReport,
  refreshSeasonCards,
  latestPlayedGame,
  withGameNumbers,
  buildTeamReportDraft,
  findTeamReport,
  pickReportPlayers,
  reportPlayerOf,
  teamReportKeys,
  teamReportName,
} from "../team-report";

const line = (over: Partial<SeasonLine> = {}): SeasonLine => ({
  gp: 10,
  gs: null,
  mpg: 20,
  ppg: 8,
  rpg: null,
  orpg: 1,
  drpg: null,
  apg: null,
  spg: null,
  bpg: null,
  topg: null,
  pfpg: null,
  fgPct: null,
  tpm: null,
  tpa: 30,
  tpPct: null,
  ftPct: 70,
  ftaPg: 3,
  pmPg: null,
  ...over,
});

const row = (personId: string, name: string, mpg: number): TeamPlayerRow => ({ personId, name, number: personId, line: line({ mpg }), stints: 1 });
const named = (personId: string) => ({ personId, name: personId, value: 1 });
const who = (over: Partial<WhoDoesWhat> = {}): WhoDoesWhat => ({ threes: [], offensiveGlass: [], toTheLine: [], freeThrows: null, ...over });

// Most minutes first, as teamPlayers orders them.
const rows = [row("1", "Lind", 32), row("2", "Berg", 30), row("3", "Ali", 28), row("4", "Nyström", 20), row("5", "Ek", 12)];

describe("teamReportName", () => {
  it("names the team and the game's day", () => {
    expect(teamReportName("AIK", { id: "9", at: "2026-11-28T15:00:00Z", home: false })).toBe("AIK · Sat 28 Nov");
  });

  it("is the team alone without a game", () => {
    expect(teamReportName("AIK", null)).toBe("AIK");
  });

  it("never names a report with nothing", () => {
    expect(teamReportName("  ", null)).toBe("Opponent");
  });
});

describe("pickReportPlayers", () => {
  it("starts with the shooter, the offensive rebounder and the player at the line", () => {
    const picked = pickReportPlayers(rows, who({ threes: [named("4")], offensiveGlass: [named("5")], toTheLine: [named("2")] }));
    expect(picked.map((r) => r.personId)).toEqual(["4", "5", "2"]);
  });

  it("names a player once and tops up with the most minutes", () => {
    const picked = pickReportPlayers(rows, who({ threes: [named("3")], offensiveGlass: [named("3")], toTheLine: [named("3")] }));
    expect(picked.map((r) => r.personId)).toEqual(["3", "1", "2"]);
  });

  it("skips a leader who isn't on the roster", () => {
    expect(pickReportPlayers(rows, who({ threes: [named("99")] })).map((r) => r.personId)).toEqual(["1", "2", "3"]);
  });

  it("takes what there is from a short roster", () => {
    expect(pickReportPlayers(rows.slice(0, 2), who()).map((r) => r.personId)).toEqual(["1", "2"]);
    expect(pickReportPlayers([], who())).toEqual([]);
  });
});

const key = (end: TeamKey["end"], metric: TeamKey["metric"], high: boolean, value: number, place: number, score: number): TeamKey => ({
  end,
  metric,
  high,
  value,
  place,
  of: 12,
  score,
});

describe("teamReportKeys", () => {
  it("is empty while it's too early to say", () => {
    expect(teamReportKeys({ status: "early", games: 3, withBall: [], withoutBall: [] }, null)).toBe("");
    expect(teamReportKeys(null, null)).toBe("");
  });

  it("is empty when nothing stands out", () => {
    expect(teamReportKeys({ status: "ready", games: 9, withBall: [], withoutBall: [] }, null)).toBe("");
  });

  it("writes the three surest keys from both ends", () => {
    const keys: TeamKeys = {
      status: "ready",
      games: 12,
      withBall: [key("own", "threeRate", true, 0.44, 1, 2.5), key("own", "pace", true, 78, 1, 4)],
      withoutBall: [key("allowed", "orebPct", false, 0.22, 2, 3), key("allowed", "ppp", false, 0.94, 1, 2.1)],
    };
    expect(teamReportKeys(keys, "Norra")).toBe(
      [
        "Play fast: 78 possessions a game, most in Norra.",
        "Clean the defensive glass: opponents win 22% of their misses, 2nd of 12.",
        "Shoot a lot of threes: 44% of shots, most in Norra.",
      ].join("\n"),
    );
  });
});

const team = { competitionId: 41001, teamId: 7, name: "AIK" };
const game = { id: "2903959", at: "2026-11-28T15:00:00Z", home: false };
const card = { kind: "season" } as unknown as StatsCardSpec;

describe("buildTeamReportDraft", () => {
  it("knows the opponent and the game, starts with Keys, the players and their cards, and the season's sections hidden", () => {
    let n = 0;
    const draft = buildTeamReportDraft(
      {
        team,
        game,
        keys: "Play fast.",
        players: [
          { player: reportPlayerOf(rows[0], "AIK"), stats: card },
          { player: reportPlayerOf(rows[1], "AIK"), stats: null },
        ],
      },
      () => `s${++n}`,
    );
    expect(draft.opponent).toBe("AIK");
    expect(draft.title).toBeNull();
    expect(draft.team).toEqual(team);
    expect(draft.game).toEqual(game);
    expect(draft.intro).toBe("");
    expect(draft.blocks?.map((b) => [b.id, b.hidden, b.text ?? null])).toEqual([
      ["keys", false, "Play fast."],
      ["players", false, null],
      ["team", false, null],
      ["profile", true, null],
      ["games", true, null],
    ]);
    expect(draft.sections.map((s) => [s.id, s.player.name, s.player.teamName, s.stats])).toEqual([
      ["s1", "Lind", "AIK", card],
      ["s2", "Berg", "AIK", null],
    ]);
  });
});

describe("the draft's team and game", () => {
  const base = { v: 1, title: null, opponent: "AIK", intro: "", sections: [], placements: {}, order: [] };

  it("survive a save and a read", () => {
    const draft = parseReportDraft({ ...base, team, game });
    expect(draft?.team).toEqual(team);
    expect(draft?.game).toEqual(game);
  });

  it("are null in a draft from before them, or when they can't be read", () => {
    expect(parseReportDraft(base)).toMatchObject({ team: null, game: null });
    expect(parseReportDraft({ ...base, team: { competitionId: "41001", teamId: 7, name: "AIK" }, game: { id: "9", at: "soon", home: false } })).toMatchObject({
      team: null,
      game: null,
    });
  });
});

describe("findTeamReport", () => {
  const draftRow = (playlistId: string, over: Partial<ReportDraftRow> = {}): ReportDraftRow => ({
    playlistId,
    updatedAt: "2026-11-20T10:00:00Z",
    title: null,
    players: 3,
    team,
    game,
    ...over,
  });
  const space = new Set(["a", "b", "c", "d"]);

  it("finds the team's report for the game", () => {
    expect(findTeamReport([draftRow("a")], space, team, game.id)).toBe("a");
  });

  it("keeps another game's report apart", () => {
    expect(findTeamReport([draftRow("a", { game: { ...game, id: "1" } })], space, team, game.id)).toBeNull();
  });

  it("without a game, finds the report started with none", () => {
    const list = [draftRow("a"), draftRow("b", { game: null })];
    expect(findTeamReport(list, space, team, null)).toBe("b");
  });

  it("takes the newest of several", () => {
    const list = [draftRow("a"), draftRow("b", { updatedAt: "2026-11-21T10:00:00Z" })];
    expect(findTeamReport(list, space, team, game.id)).toBe("b");
  });

  it("leaves out other spaces, other teams and reports not started from a team", () => {
    const list = [
      draftRow("x"),
      draftRow("c", { team: { ...team, teamId: 8 } }),
      draftRow("d", { team: null }),
    ];
    expect(findTeamReport(list, space, team, game.id)).toBeNull();
  });
});

describe("shirt numbers from the team's latest game", () => {
  const fx = (matchId: number, at: string, status: string, teams: number[]) =>
    ({ matchId, matchTimeUTC: at, matchStatus: status, matchType: "REGULAR", statsSource: "x", venueName: "", competitors: teams.map((teamId) => ({ teamId, teamName: "", scoreString: "", isHomeCompetitor: 0, logoUrl: "" })) }) as const;

  it("finds the newest complete game the team played", () => {
    const fixtures = [fx(1, "2026-10-01 18:00:00", "COMPLETE", [7, 2]), fx(2, "2026-11-01 18:00:00", "COMPLETE", [3, 7]), fx(3, "2026-12-01 18:00:00", "SCHEDULED", [7, 4]), fx(4, "2026-11-20 18:00:00", "COMPLETE", [2, 3])];
    expect(latestPlayedGame(fixtures as never, 7)?.matchId).toBe(2);
    expect(latestPlayedGame(fixtures as never, 99)).toBeNull();
  });

  it("reads the team's numbers and gives them to players the roster left without", () => {
    const numbers = gameShirtNumbers(
      [
        { personId: 11, shirtNumber: "23", teamId: 7 },
        { personId: 12, shirtNumber: " 4 ", teamId: 7 },
        { personId: 13, shirtNumber: "9", teamId: 2 },
        { personId: 14, shirtNumber: "", teamId: 7 },
      ],
      7,
    );
    expect([...numbers]).toEqual([["11", "23"], ["12", "4"]]);
    const player = (id: string, number: string | null) => ({ player: { id, name: id, number, teamId: null, teamName: "AIK" }, stats: null });
    const out = withGameNumbers([player("11", null), player("12", "5"), player("15", null)], numbers);
    expect(out.map((p) => p.player.number)).toEqual(["23", "5", null]);
  });
});

describe("duplicating a report", () => {
  const AIK = { competitionId: 41001, teamId: 7, name: "AIK" };
  const old = { id: "100", at: "2026-12-06T15:00:00Z", home: true };
  const next = { id: "200", at: "2026-12-20T15:00:00Z", home: false };
  const alva = { id: "1", name: "Alva Berg", number: "7", teamId: null, teamName: "AIK" };
  const season = { competitionId: 41001, leagueId: "superettan-herr", seasonId: "2026-27", label: "Superettan Herr 2026/27" };
  const seasonCard = (ppg: number): StatsCardSpec => ({
    type: "stats", v: 1, source: "genius_hosted", scope: "season", player: alva, season, line: line({ ppg }),
    columns: ["pts", "reb", "stl"], heading: "Scorer", details: null, note: "Left hand", asOf: "2026-12-01T00:00:00Z",
  }) as StatsCardSpec;

  function source(): ReportDraft {
    let d: ReportDraft = { ...emptyDraft(), team: AIK, game: old, title: "AIK · Sat 6 Dec" };
    d = addSections(d, [alva], () => "s1");
    d = setNote(d, "s1", "Drives left.");
    d = setSectionNumber(d, "s1", "23");
    d = setStats(d, "s1", seasonCard(10));
    return { ...d, placements: { "m1:4": "s1" }, order: ["m1:4", "m1:2"] };
  }

  it("copies everything but the game and the title", () => {
    const src = source();
    const copy = duplicateReportDraft(src, { game: next, title: "AIK · Sun 20 Dec" });
    expect(copy).toEqual({ ...src, game: next, title: "AIK · Sun 20 Dec" });
    // A copy, not the same objects: an edit to one leaves the other.
    expect(copy.sections[0]).not.toBe(src.sections[0]);
    expect(copy.placements).not.toBe(src.placements);
  });

  it("names a team report for its game, anything else with “copy”", () => {
    expect(duplicateReportName({ title: "AIK · Sat 6 Dec", team: AIK }, next)).toBe(teamReportName("AIK", next));
    expect(duplicateReportName({ title: "Press defence", team: null }, null)).toBe("Press defence copy");
    expect(duplicateReportName({ title: "AIK · Sat 6 Dec", team: AIK }, null)).toBe("AIK · Sat 6 Dec copy");
    expect(duplicateReportName({ title: "x".repeat(200), team: null }, null).endsWith(" copy")).toBe(true);
  });

  it("prepares for the next game unless that is the source's own", () => {
    expect(duplicateGame(old, next)).toEqual(next);
    expect(duplicateGame(next, next)).toBeNull();
    expect(duplicateGame(old, null)).toBeNull();
    expect(duplicateGame(null, next)).toEqual(next);
  });

  it("finds the latest report on the team for another game", () => {
    const row = (playlistId: string, updatedAt: string, over: Partial<ReportDraftRow> = {}): ReportDraftRow => ({ playlistId, updatedAt, title: null, players: 1, team: AIK, game: old, ...over });
    const rows = [
      row("older", "2026-11-01T00:00:00Z"),
      row("newer", "2026-12-07T00:00:00Z", { game: null }),
      row("for-next", "2026-12-09T00:00:00Z", { game: next }),
      row("other-team", "2026-12-10T00:00:00Z", { team: { ...AIK, teamId: 8 } }),
      row("elsewhere", "2026-12-10T00:00:00Z"),
    ];
    const inSpace = new Set(["older", "newer", "for-next", "other-team"]);
    expect(lastTeamReport(rows, inSpace, AIK, next.id)?.playlistId).toBe("newer");
    expect(lastTeamReport(rows, inSpace, { competitionId: 1, teamId: 1 }, next.id)).toBeNull();
  });

  it("makes season cards again from today's line, keeping the coach's choices and number", () => {
    const lines = new Map([["1", { personId: "1", name: "Alva Berg", line: line({ ppg: 14, rpg: 5, spg: 1.5 }), stints: 1 }]]);
    const out = refreshSeasonCards(source(), lines, season);
    const card = out.sections[0].stats!;
    expect(card.scope).toBe("season");
    expect(card.scope === "season" && card.line.ppg).toBe(14);
    expect(card).toMatchObject({ columns: ["pts", "reb", "stl"], heading: "Scorer", note: "Left hand" });
    expect(card.player.number).toBe("23");
    // Another competition, or no line today: as it was.
    expect(refreshSeasonCards(source(), lines, { ...season, competitionId: 1 })).toEqual(source());
    expect(refreshSeasonCards(source(), new Map(), season)).toEqual(source());
  });
});
