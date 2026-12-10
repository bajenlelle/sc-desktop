import { describe, expect, it } from "vitest";
import {
  draftFaces,
  filterReportList,
  gameCountdown,
  gamePlayed,
  groupReportList,
  mergeReportList,
  reportGameFacts,
  reportListName,
  reportStatusLabel,
  type ReportDraftRow,
  type ReportListItem,
  type ReportRow,
} from "../scouting-report-list";
import { teamReportName } from "../team-report";

const NOW = new Date("2026-11-10T12:00:00Z");

const playlists = [
  { id: "pl-aik", name: "AIK scout" },
  { id: "pl-sod", name: "Södertälje" },
  { id: "pl-ume", name: "Umeå away" },
];

function report(over: Partial<ReportRow> & Pick<ReportRow, "id" | "playlistId">): ReportRow {
  return {
    title: "Report",
    updatedAt: "2026-11-01T10:00:00Z",
    expiresAt: "2026-12-01T10:00:00Z",
    revokedAt: null,
    opens: 0,
    ...over,
  };
}

function draft(over: Partial<ReportDraftRow> & Pick<ReportDraftRow, "playlistId">): ReportDraftRow {
  return { updatedAt: "2026-11-01T10:00:00Z", title: null, players: 0, ...over };
}

describe("mergeReportList", () => {
  it("lists a live report with its opens and expiry", () => {
    const [item] = mergeReportList([report({ id: "r1", playlistId: "pl-aik", title: "AIK scouting", opens: 14 })], [], playlists, NOW);
    expect(item).toEqual<ReportListItem>({
      playlistId: "pl-aik",
      playlistName: "AIK scout",
      reportId: "r1",
      title: "AIK scouting",
      status: "live",
      expiresAt: "2026-12-01T10:00:00Z",
      endedAt: null,
      opens: 14,
      players: 0,
      changedAt: "2026-11-01T10:00:00Z",
      ownClips: false,
      team: null,
      game: null,
      faces: [],
    });
  });

  it("counts a kept report (no expiry) as live", () => {
    const [item] = mergeReportList([report({ id: "r1", playlistId: "pl-aik", expiresAt: null })], [], playlists, NOW);
    expect(item.status).toBe("live");
    expect(item.expiresAt).toBeNull();
  });

  it("says expired once the expiry has passed, ended at the expiry", () => {
    const [item] = mergeReportList([report({ id: "r1", playlistId: "pl-aik", expiresAt: "2026-11-05T10:00:00Z", opens: 3 })], [], playlists, NOW);
    expect(item.status).toBe("expired");
    expect(item.endedAt).toBe("2026-11-05T10:00:00Z");
    expect(item.opens).toBe(3);
  });

  it("says stopped when the report was switched off, ended when it was", () => {
    const [item] = mergeReportList(
      [report({ id: "r1", playlistId: "pl-aik", revokedAt: "2026-11-03T09:00:00Z", updatedAt: "2026-11-03T09:00:00Z" })],
      [],
      playlists,
      NOW,
    );
    expect(item.status).toBe("stopped");
    expect(item.endedAt).toBe("2026-11-03T09:00:00Z");
  });

  it("shows a playlist's report that is not switched off over its older stopped ones", () => {
    const items = mergeReportList(
      [
        report({ id: "old", playlistId: "pl-aik", revokedAt: "2026-10-20T09:00:00Z", updatedAt: "2026-10-20T09:00:00Z" }),
        report({ id: "now", playlistId: "pl-aik", updatedAt: "2026-10-10T09:00:00Z" }),
      ],
      [],
      playlists,
      NOW,
    );
    expect(items.map((i) => i.reportId)).toEqual(["now"]);
  });

  it("shows the latest of a playlist's stopped reports when none is on", () => {
    const items = mergeReportList(
      [
        report({ id: "first", playlistId: "pl-aik", revokedAt: "2026-10-20T09:00:00Z", updatedAt: "2026-10-20T09:00:00Z" }),
        report({ id: "second", playlistId: "pl-aik", revokedAt: "2026-11-02T09:00:00Z", updatedAt: "2026-11-02T09:00:00Z" }),
      ],
      [],
      playlists,
      NOW,
    );
    expect(items.map((i) => i.reportId)).toEqual(["second"]);
  });

  it("lists a draft never shared, titled by the draft or else the playlist", () => {
    const items = mergeReportList(
      [],
      [draft({ playlistId: "pl-sod", title: "Södertälje scouting", players: 4 }), draft({ playlistId: "pl-ume" })],
      playlists,
      NOW,
    );
    const byPlaylist = Object.fromEntries(items.map((i) => [i.playlistId, i]));
    expect(byPlaylist["pl-sod"]).toMatchObject({ status: "draft", reportId: null, title: "Södertälje scouting", players: 4, opens: 0, expiresAt: null });
    expect(byPlaylist["pl-ume"]).toMatchObject({ status: "draft", title: "Umeå away" });
  });

  it("joins a shared report with its draft: the report's status, the draft's title (renamed since sharing) and players", () => {
    const [item] = mergeReportList(
      [report({ id: "r1", playlistId: "pl-aik", title: "AIK scouting" })],
      [draft({ playlistId: "pl-aik", title: "AIK (edited)", players: 5 })],
      playlists,
      NOW,
    );
    expect(item).toMatchObject({ status: "live", title: "AIK (edited)", players: 5 });
  });

  it("dates the change by whichever of the report and draft changed last", () => {
    const [item] = mergeReportList(
      [report({ id: "r1", playlistId: "pl-aik", updatedAt: "2026-11-01T10:00:00Z" })],
      [draft({ playlistId: "pl-aik", updatedAt: "2026-11-04T10:00:00Z" })],
      playlists,
      NOW,
    );
    expect(item.changedAt).toBe("2026-11-04T10:00:00Z");
  });

  it("leaves out reports and drafts whose playlist isn't listed (another space, or deleted)", () => {
    const items = mergeReportList(
      [report({ id: "r1", playlistId: "pl-other" }), report({ id: "r2", playlistId: null })],
      [draft({ playlistId: "pl-gone" })],
      playlists,
      NOW,
    );
    expect(items).toEqual([]);
  });

  it("puts the most recently changed first", () => {
    const items = mergeReportList(
      [report({ id: "r1", playlistId: "pl-aik", updatedAt: "2026-11-02T10:00:00Z" })],
      [draft({ playlistId: "pl-sod", updatedAt: "2026-11-05T10:00:00Z" }), draft({ playlistId: "pl-ume", updatedAt: "2026-10-30T10:00:00Z" })],
      playlists,
      NOW,
    );
    expect(items.map((i) => i.playlistId)).toEqual(["pl-sod", "pl-aik", "pl-ume"]);
  });
});

describe("filterReportList", () => {
  const items = mergeReportList(
    [
      report({ id: "r1", playlistId: "pl-aik", title: "AIK scouting" }),
      report({ id: "r2", playlistId: "pl-ume", title: "Umeå", revokedAt: "2026-11-03T09:00:00Z" }),
    ],
    [draft({ playlistId: "pl-sod", title: "Södertälje scouting" })],
    playlists,
    NOW,
  );

  it("keeps everything for All", () => {
    expect(filterReportList(items, "all", "")).toHaveLength(3);
  });

  it("keeps what has been shared, stopped and expired included, for Shared", () => {
    expect(filterReportList(items, "shared", "").map((i) => i.playlistId).sort()).toEqual(["pl-aik", "pl-ume"]);
  });

  it("keeps the drafts for Drafts", () => {
    expect(filterReportList(items, "drafts", "").map((i) => i.playlistId)).toEqual(["pl-sod"]);
  });

  it("names a shared report whose draft has no title by the shared title", () => {
    const [item] = mergeReportList([report({ id: "r1", playlistId: "pl-aik", title: "AIK scouting" })], [draft({ playlistId: "pl-aik" })], playlists, NOW);
    expect(item.title).toBe("AIK scouting");
  });

  it("searches title and playlist name, ignoring case and accents", () => {
    expect(filterReportList(items, "all", "sodertalje").map((i) => i.playlistId)).toEqual(["pl-sod"]);
    expect(filterReportList(items, "all", "UMEA AWAY").map((i) => i.playlistId)).toEqual(["pl-ume"]);
    expect(filterReportList(items, "all", "scouting aik").map((i) => i.playlistId)).toEqual(["pl-aik"]);
  });
});

describe("a report's own clips", () => {
  it("lists a report that owns its clips from the start, before any draft, and says it owns them", () => {
    const own = [...playlists, { id: "pl-own", name: "Djurgården · Sat 28 Nov", kind: "report" as const, createdAt: "2026-11-20T09:00:00Z" }];
    const items = mergeReportList([], [], own, NOW);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ playlistId: "pl-own", title: "Djurgården · Sat 28 Nov", status: "draft", changedAt: "2026-11-20T09:00:00Z", ownClips: true });
  });
});

describe("reportStatusLabel", () => {
  const base: ReportListItem = {
    playlistId: "p",
    playlistName: "P",
    reportId: "r",
    title: "T",
    status: "live",
    expiresAt: "2026-11-26T12:00:00Z",
    endedAt: null,
    opens: 0,
    players: 0,
    changedAt: "2026-11-01T10:00:00Z",
    ownClips: false,
    team: null,
    game: null,
    faces: [],
  };

  it("says when a shared report expires, or that a kept one never does", () => {
    expect(reportStatusLabel(base)).toBe("Shared · expires 26 Nov 2026");
    expect(reportStatusLabel({ ...base, expiresAt: null })).toBe("Shared · never expires");
  });

  it("says when an ended report expired or was stopped", () => {
    expect(reportStatusLabel({ ...base, status: "expired", endedAt: "2026-11-05T10:00:00Z" })).toBe("Expired 5 Nov 2026");
    expect(reportStatusLabel({ ...base, status: "stopped", endedAt: "2026-11-03T09:00:00Z" })).toBe("Stopped 3 Nov 2026");
  });

  it("calls a draft a draft", () => {
    expect(reportStatusLabel({ ...base, status: "draft", reportId: null, expiresAt: null })).toBe("Draft");
  });
});

describe("draftFaces", () => {
  it("reads the sections' players with the coach's number where there is one", () => {
    const sections = [
      { id: "s1", player: { id: "1", name: "Alva Berg", number: "7" } },
      { id: "s2", player: { id: "2", name: "Ola Nilsson", number: "12" }, number: "4" },
      { id: "s3", player: { id: "3", name: "Ines Ek", number: "9" }, number: null },
      { id: "s4", player: { name: "No id" } },
      "junk",
    ];
    expect(draftFaces(sections)).toEqual([
      { id: "1", name: "Alva Berg", number: "7" },
      { id: "2", name: "Ola Nilsson", number: "4" },
      { id: "3", name: "Ines Ek", number: null },
    ]);
    expect(draftFaces(null)).toEqual([]);
    expect(draftFaces(sections, 1)).toHaveLength(1);
  });

  it("carries the draft's team, game and faces into the list item", () => {
    const game = { id: "g1", at: "2026-11-14T15:00:00Z", home: false };
    const team = { competitionId: 1, teamId: 2, name: "AIK" };
    const faces = [{ id: "1", name: "Alva Berg", number: "7" }];
    const [item] = mergeReportList([], [draft({ playlistId: "pl-aik", team, game, faces })], playlists, NOW);
    expect(item).toMatchObject({ team, game, faces });
  });
});

describe("groupReportList", () => {
  const item = (id: string, at: string | null, changedAt = "2026-11-01T10:00:00Z"): ReportListItem => ({
    playlistId: id,
    playlistName: id,
    reportId: null,
    title: id,
    status: "draft",
    expiresAt: null,
    endedAt: null,
    opens: 0,
    players: 0,
    changedAt,
    ownClips: true,
    team: null,
    game: at ? { id: `g-${id}`, at, home: true } : null,
    faces: [],
  });

  it("puts coming games soonest first, played ones latest first, then reports with no game", () => {
    const groups = groupReportList(
      [
        item("none", null),
        item("late", "2026-11-21T15:00:00Z"),
        item("old", "2026-10-30T15:00:00Z"),
        item("soon", "2026-11-14T15:00:00Z"),
        item("recent", "2026-11-07T15:00:00Z"),
      ],
      NOW,
    );
    expect(groups.map((g) => [g.key, g.items.map((i) => i.playlistId)])).toEqual([
      ["coming", ["soon", "late"]],
      ["played", ["recent", "old"]],
      ["none", ["none"]],
    ]);
  });

  it("keeps today's game coming up until three hours after it starts, and leaves empty groups out", () => {
    expect(gamePlayed({ at: "2026-11-10T10:00:00Z" }, NOW)).toBe(false);
    expect(gamePlayed({ at: "2026-11-10T09:00:00Z" }, NOW)).toBe(true);
    expect(groupReportList([item("today", "2026-11-10T11:00:00Z")], NOW).map((g) => g.key)).toEqual(["coming"]);
    expect(groupReportList([], NOW)).toEqual([]);
  });
});

describe("reportGameFacts", () => {
  const fixture = (status: string, own: string, their: string) => ({
    matchId: 2903959,
    matchTimeUTC: "2026-11-28 15:00:00",
    matchStatus: status,
    matchType: "REGULAR",
    statsSource: "x",
    venueName: "",
    competitors: [
      { teamId: 1, teamName: "Bajen", scoreString: own, isHomeCompetitor: 1, logoUrl: "https://x/bajen.png" },
      { teamId: 7, teamName: "AIK", scoreString: their, isHomeCompetitor: 0, logoUrl: "https://x/aik.png" },
    ],
  });
  const game = { id: "2903959" };

  it("gives the opponent's crest and the result from our side once the game is complete", () => {
    expect(reportGameFacts([fixture("COMPLETE", "78", "71")], game, 7)).toEqual({ crest: "https://x/aik.png", score: { own: 78, their: 71 }, outcome: "W" });
    expect(reportGameFacts([fixture("COMPLETE", "60", "64")], game, 7)?.outcome).toBe("L");
  });

  it("has no score before the game, and nothing for a game or team the fixtures don't have", () => {
    expect(reportGameFacts([fixture("SCHEDULED", "", "")], game, 7)).toEqual({ crest: "https://x/aik.png", score: null, outcome: null });
    expect(reportGameFacts([fixture("COMPLETE", "1", "2")], { id: "1" }, 7)).toBeNull();
    expect(reportGameFacts([fixture("COMPLETE", "1", "2")], game, 99)).toBeNull();
  });
});

describe("gameCountdown", () => {
  const now = new Date(2026, 10, 10, 12, 0);
  it("counts calendar days to the game", () => {
    expect(gameCountdown(new Date(2026, 10, 10, 19, 0).toISOString(), now)).toBe("Today");
    expect(gameCountdown(new Date(2026, 10, 11, 9, 0).toISOString(), now)).toBe("Tomorrow");
    expect(gameCountdown(new Date(2026, 10, 14, 15, 0).toISOString(), now)).toBe("In 4 days");
    expect(gameCountdown(new Date(2026, 10, 9, 15, 0).toISOString(), now)).toBeNull();
  });
});

describe("reportListName", () => {
  const AIK = { competitionId: 1, teamId: 7, name: "AIK" };
  const game = { id: "g", at: "2026-11-28T15:00:00Z", home: false };
  const auto = teamReportName("AIK", game);

  it("shows the team alone for a report still named the way it was made", () => {
    expect(reportListName({ title: auto, team: AIK, game })).toBe("AIK");
    expect(reportListName({ title: "AIK", team: AIK, game: null })).toBe("AIK");
  });

  it("shows any other name whole: a copy, a rename, a report whose game changed", () => {
    expect(reportListName({ title: `${auto} copy`, team: AIK, game: null })).toBe(`${auto} copy`);
    expect(reportListName({ title: "AIK · press break", team: AIK, game })).toBe("AIK · press break");
    expect(reportListName({ title: auto, team: AIK, game: null })).toBe(auto);
    expect(reportListName({ title: "Press defence", team: null, game: null })).toBe("Press defence");
  });
});
