import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent, StoredMatch, SyncPoint } from "../../types/match";
import { withCheck } from "../sync-check";
import {
  byGameDate,
  EMPTY_FILTER,
  filterLibrary,
  finalScore,
  gameIssues,
  groupByMonth,
  isCurrentSummary,
  librarySummary,
  needsAttention,
  needsCheck,
  parseFinalScore,
  parseLibraryFilter,
  parseLibrarySummary,
  resultFor,
  summaryKey,
  teamSide,
} from "../library-summary";

// One quarter from 13:00:00, a play every 20 s for ten minutes; the tip-off at 60 s in the video.
const TIP = Date.parse("2026-11-22T13:00:00Z");
const iso = (s: number) => new Date(TIP + s * 1000).toISOString();
const events: PlayByPlayEvent[] = Array.from({ length: 30 }, (_, i) => ({
  eventId: i + 1,
  type: i % 3 === 0 ? "2pt" : "rebound",
  subType: "",
  period: 1,
  gameClockTime: `0${9 - Math.floor((i * 20) / 60)}:00`.slice(-5),
  realWorldTime: iso(i * 20),
  isSuccessful: i % 3 === 0 ? 1 : 0,
  qualifiers: [],
  scoreHome: i % 3 === 0 ? 2 * (i / 3 + 1) : null,
  scoreAway: i % 3 === 0 ? i / 3 : null,
}));
const sync: SyncPoint = { syncVideoTime: 60, syncRealWorldTime: iso(0) };
const VIDEO = "/videos/game.mp4";

function game(over: Partial<StoredMatch> = {}): StoredMatch {
  return {
    id: "m1",
    title: "Blackeberg vs Umeå",
    date: "2026-12-06",
    homeTeam: { name: "KFUM Blackebergs IK", color: "#000" },
    awayTeam: { name: "KFUM Umeå BSKT", color: "#fff" },
    homeRoster: [],
    awayRoster: [],
    videoUrl: VIDEO,
    syncPoint: sync,
    events: [],
    ...over,
  };
}

const summarize = (over: Partial<Parameters<typeof librarySummary>[0]> = {}) =>
  librarySummary({ matchId: "m1", events, videoUrl: VIDEO, sync, durationS: 2000, cuts: [], now: new Date("2026-12-10T12:00:00Z"), ...over });

describe("summaryKey", () => {
  it("is the same for a sync whose keys come back from the database in another order", () => {
    const reordered = { syncRealWorldTime: sync.syncRealWorldTime, syncVideoTime: 60 } as SyncPoint;
    expect(summaryKey(VIDEO, reordered)).toBe(summaryKey(VIDEO, sync));
  });

  it("changes with the sync or the video", () => {
    expect(summaryKey(VIDEO, { ...sync, syncVideoTime: 61 })).not.toBe(summaryKey(VIDEO, sync));
    expect(summaryKey("/other.mp4", sync)).not.toBe(summaryKey(VIDEO, sync));
    expect(summaryKey(VIDEO, null)).not.toBe(summaryKey(VIDEO, sync));
  });
});

describe("librarySummary", () => {
  it("finds nothing wrong in a video that holds every play", () => {
    const s = summarize();
    expect(s.issues).toEqual({ pastEnd: 0, overlaps: false, jumps: 0 });
    expect(s.durationS).toBe(2000);
    expect(isCurrentSummary(s, game())).toBe(true);
  });

  it("counts the plays past the end of a video that stops early", () => {
    // Plays at 60 + 20·i s: a 400 s video holds i ≤ 17.
    expect(summarize({ durationS: 400 }).issues.pastEnd).toBe(12);
  });

  it("counts the jumps not answered, and says when the cuts aren't known", () => {
    expect(summarize({ cuts: [386] }).issues.jumps).toBe(1);
    expect(summarize({ cuts: [386], sync: withCheck(sync, events[18]) }).issues.jumps).toBe(0);
    expect(summarize({ cuts: null }).issues.jumps).toBeNull();
  });

  it("has nothing to say about a game with no sync", () => {
    const s = summarize({ sync: null, durationS: 100, cuts: [386] });
    expect(s.issues).toEqual({ pastEnd: 0, overlaps: false, jumps: 0 });
  });

  it("reads quarters that overlap in the video, until the fixes are checked", () => {
    // A second quarter whose plays the sync puts inside the first.
    const q2 = events.slice(0, 10).map((e, i) => ({ ...e, eventId: 100 + i, period: 2, realWorldTime: iso(900 + i * 20) }));
    const overlapping: SyncPoint = { ...sync, periods: { "2": { syncVideoTime: 200, syncRealWorldTime: iso(900) } } };
    expect(summarize({ events: [...events, ...q2], sync: overlapping, durationS: 4000 }).issues.overlaps).toBe(true);
  });
});

describe("finalScore", () => {
  it("is each side's highest running score, read back from the table as it was kept", () => {
    expect(finalScore(events)).toEqual({ home: 20, away: 9 });
    expect(parseFinalScore({ home: 20, away: 9 })).toEqual({ home: 20, away: 9 });
    expect(parseFinalScore({ home: "20" })).toBeNull();
    expect(parseFinalScore(null)).toBeNull();
  });

  it("is null without a score", () => {
    expect(finalScore([{ scoreHome: 2, scoreAway: 0 }, { scoreHome: 2, scoreAway: 3 }, { scoreHome: null, scoreAway: null }])).toEqual({ home: 2, away: 3 });
    expect(finalScore([{ scoreHome: null, scoreAway: null }])).toBeNull();
  });
});

describe("parseLibrarySummary", () => {
  it("takes a stored summary back and refuses anything else", () => {
    const s = summarize();
    expect(parseLibrarySummary(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(parseLibrarySummary(null)).toBeNull();
    expect(parseLibrarySummary({ v: 2 })).toBeNull();
  });
});

describe("needsCheck", () => {
  it("checks a game without a summary, or one its sync has moved on from, and nothing on a timer", () => {
    expect(needsCheck(game())).toBe(true);
    expect(needsCheck(game({ librarySummary: summarize() }))).toBe(false);
    expect(needsCheck(game({ librarySummary: summarize({ cuts: null }) }))).toBe(false);
    expect(needsCheck(game({ librarySummary: summarize(), syncPoint: { ...sync, syncVideoTime: 70 } }))).toBe(true);
    expect(needsCheck(game({ isDemo: true }))).toBe(false);
  });
});

describe("gameIssues", () => {
  it("says nothing about a game that is fine", () => {
    expect(gameIssues(game({ librarySummary: summarize() }), "ok")).toEqual([]);
  });

  it("puts a video that can't play first, then what may be off", () => {
    const issues = gameIssues(game({ librarySummary: summarize({ cuts: [386], durationS: 400 }) }), "missing");
    expect(issues.map((i) => i.kind)).toEqual(["missing", "jumps", "past_end"]);
    expect(issues[1].detail).toBe("The video jumps once during play, so later plays may be off.");
    expect(issues[2].label).toBe("Video ends early");
    expect(needsAttention(issues)).toBe(true);
  });

  it("notes a game not synced, or without a video, without asking for attention", () => {
    const notSynced = gameIssues(game({ syncPoint: undefined }), "ok");
    expect(notSynced.map((i) => i.kind)).toEqual(["not_synced"]);
    expect(needsAttention(notSynced)).toBe(false);
    expect(gameIssues(game({ videoUrl: undefined }), undefined).map((i) => i.kind)).toEqual(["no_video"]);
  });

  it("puts the league's incomplete stats on the row, whatever the video, after a video that can't play", () => {
    const statsCheck = { ok: false, issues: [{ kind: "ends_early" as const }], lastPlay: { period: 2, clock: "02:14" }, feedScore: [50, 38] as [number, number] };
    const noVideo = gameIssues(game({ videoUrl: undefined, statsCheck }), undefined);
    expect(noVideo.map((i) => i.kind)).toEqual(["stats_incomplete", "no_video"]);
    expect(noVideo[0]).toMatchObject({ severity: "warning", label: "Stats incomplete", detail: "League stats stop at Q2 2:14 (50–38)." });
    expect(needsAttention(noVideo)).toBe(true);
    const missing = gameIssues(game({ librarySummary: summarize({ cuts: [386] }), statsCheck }), "missing");
    expect(missing.map((i) => i.kind)).toEqual(["missing", "stats_incomplete", "jumps"]);
    expect(gameIssues(game({ syncPoint: undefined, statsCheck }), "ok").map((i) => i.kind)).toEqual(["stats_incomplete", "not_synced"]);
  });

  it("says when the league has updated the stats since the import", () => {
    const issues = gameIssues(game({ librarySummary: summarize(), statsCheck: { ok: false, issues: [{ kind: "outdated", missing: 3 }] } }), "ok");
    expect(issues).toEqual([
      { kind: "stats_incomplete", severity: "warning", label: "Stats updated", detail: "The league has updated the stats since this game was imported." },
    ]);
  });

  it("says nothing about stats that passed or were never checked", () => {
    expect(gameIssues(game({ librarySummary: summarize(), statsCheck: { ok: true, issues: [] } }), "ok")).toEqual([]);
    expect(gameIssues(game({ librarySummary: summarize(), statsCheck: null }), "ok")).toEqual([]);
  });

  it("ignores a summary for an older sync", () => {
    const stale = game({ librarySummary: summarize({ cuts: [386] }), syncPoint: { ...sync, syncVideoTime: 70 } });
    expect(gameIssues(stale, "ok")).toEqual([]);
  });
});

describe("teamSide and resultFor", () => {
  it("finds the space's team by name and reads the result from its side", () => {
    expect(teamSide(game(), "Blackeberg Basket")).toBe("home");
    expect(teamSide(game(), "Umeå")).toBe("away");
    expect(teamSide(game(), "Fryshuset Basket")).toBeNull();
    expect(teamSide(game(), null)).toBeNull();
    expect(resultFor({ home: 61, away: 70 }, "home")).toEqual({ text: "61–70", outcome: "L" });
    expect(resultFor({ home: 61, away: 70 }, "away")).toEqual({ text: "70–61", outcome: "W" });
    expect(resultFor({ home: 61, away: 70 }, null)).toEqual({ text: "61–70", outcome: null });
    expect(resultFor(null, "home")).toBeNull();
  });
});

describe("filterLibrary", () => {
  const ours = game({ id: "a", leagueId: "basketettan-herr", seasonId: "2026-27" });
  const scouting = game({
    id: "b",
    homeTeam: { name: "Fryshuset Basket", color: "#000" },
    leagueId: "superettan-herr",
    seasonId: "2025-26",
    videoUrl: "cloud:abc/cloud-games/x/y.mp4",
  });
  const noVideo = game({ id: "c", videoUrl: undefined });
  const all = [ours, scouting, noVideo];
  const ctx = { teamName: "Blackeberg", attention: (m: StoredMatch) => m.id === "b" };
  const ids = (f: Partial<typeof EMPTY_FILTER>) => filterLibrary(all, { ...EMPTY_FILTER, ...f }, ctx).map((m) => m.id);

  it("splits the space's team's games from the others", () => {
    expect(ids({})).toEqual(["a", "b", "c"]);
    expect(ids({ scope: "team" })).toEqual(["a", "c"]);
    expect(ids({ scope: "opponents" })).toEqual(["b"]);
    // A space without a team has no split.
    expect(filterLibrary(all, { ...EMPTY_FILTER, scope: "team" }, { ...ctx, teamName: null }).length).toBe(3);
  });

  it("narrows by league, season, where the video is, and attention", () => {
    expect(ids({ leagues: ["superettan-herr"] })).toEqual(["b"]);
    expect(ids({ seasons: ["2026-27"] })).toEqual(["a"]);
    expect(ids({ video: ["cloud"] })).toEqual(["b"]);
    expect(ids({ video: ["local"] })).toEqual(["a"]);
    expect(ids({ attention: true })).toEqual(["b"]);
  });

  it("reads a stored filter back, dropping what it doesn't know", () => {
    expect(parseLibraryFilter({ scope: "team", leagues: ["x", 3], video: ["cloud", "tape"], attention: true })).toEqual({
      scope: "team",
      leagues: ["x"],
      seasons: [],
      video: ["cloud"],
      attention: true,
    });
    expect(parseLibraryFilter("nonsense")).toEqual(EMPTY_FILTER);
  });
});

describe("byGameDate and groupByMonth", () => {
  it("orders by game date, newest first, and groups by month", () => {
    const list = [
      game({ id: "nov", date: "2026-11-22" }),
      game({ id: "dec6", date: "2026-12-06" }),
      game({ id: "none", date: "" }),
      game({ id: "dec3", date: "2026-12-03" }),
    ];
    const sorted = byGameDate(list);
    expect(sorted.map((m) => m.id)).toEqual(["dec6", "dec3", "nov", "none"]);
    expect(groupByMonth(sorted).map((g) => [g.key, g.games.map((m) => m.id)])).toEqual([
      ["2026-12", ["dec6", "dec3"]],
      ["2026-11", ["nov"]],
      ["", ["none"]],
    ]);
  });
});
