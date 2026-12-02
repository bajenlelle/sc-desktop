import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent, SyncPoint } from "../../types/match";
import { resolveProject, type PlanGame } from "../highlight-export-plan";
import { playersInGames, subjectGames, subjectPlays, teamPlayers, teamResult, teamsInGames, type Who } from "../highlight-games";
import { highlightCandidates } from "../highlight-picks";
import { createProject, whoOf, type HighlightClipItem } from "../highlight-project";

const T0 = Date.UTC(2026, 10, 20, 18, 0, 0);
const SYNC = { syncVideoTime: 100, syncRealWorldTime: new Date(T0).toISOString() } as SyncPoint;
let id = 1;
/** A play `sec` seconds into the game by player `pno` of side `side` (1 home, 2 away). */
function play(sec: number, type: string, pno: number, side: 1 | 2, over: Partial<PlayByPlayEvent> = {}): PlayByPlayEvent {
  return {
    eventId: id++, type, subType: "jumpshot", period: 1, gameClockTime: "05:00", realWorldTime: new Date(T0 + sec * 1000).toISOString(),
    isSuccessful: 1, player: { playerId: 1000 + side * 100 + pno, pno, firstName: "P", familyName: `Player${pno}`, teamNumber: side },
    eventTeam: null, qualifiers: [], scoreHome: 10, scoreAway: 8, ...over,
  } as PlayByPlayEvent;
}

const game = (gid: string, home: string, away: string, events: PlayByPlayEvent[], date = "2026-11-20") => ({
  id: gid, date, homeTeam: { name: home }, awayTeam: { name: away }, syncPoint: SYNC, videoUrl: `/v/${gid}.mp4`, events,
}) as unknown as Parameters<typeof subjectGames>[0][number];

describe("a team as the subject", () => {
  const events = [
    play(30, "steal", 4, 1),
    play(34, "2pt", 9, 1, { subType: "layup" }), // a teammate's basket after the steal: one fast break
    play(60, "3pt", 5, 2),
    play(90, "3pt", 7, 1, { scoreHome: 70, scoreAway: 60 }),
    play(91, "foulon", 9, 1, { scoreHome: 70, scoreAway: 60 }), // a teammate fouled at the same clock: not the shooter's and-one
  ];
  const g = game("g1", "Home Club", "Away Club", events);
  const home: Who = { kind: "team", teamName: "Home Club" };

  it("takes every player of the team, a steal and a teammate's basket as one clip", () => {
    const plays = subjectGames([g], home)[0];
    expect(plays.candidates.map((c) => c.kind)).toEqual(["two", "three"]);
    expect(plays.candidates[0].events.map((e) => e.type)).toEqual(["steal", "2pt"]);
    expect(plays.candidates[1].andOne).toBe(false);
    expect(plays.line).toBe("Won 70–60");
    // The other team's plays are theirs.
    expect(subjectGames([g], { kind: "team", teamName: "Away Club" })[0].candidates.map((c) => c.kind)).toEqual(["three"]);
    expect(teamResult(g, "Away Club")?.line).toBe("Lost 60–70");
  });

  it("lists the team's assists and rebounds as well, and none of a team that didn't play", () => {
    const withMore = game("g2", "Home Club", "Away Club", [...events, play(95, "rebound", 3, 1), play(96, "rebound", 3, 2)]);
    expect(subjectPlays(withMore, home).filter((p) => p.kind === "rebound")).toHaveLength(1);
    expect(subjectGames([g], { kind: "team", teamName: "Nobody" })).toEqual([]);
  });

  it("lists the team's own players by the side it played on", () => {
    expect(teamPlayers([g], "Home Club").map((p) => p.number).sort()).toEqual(["4", "7", "9"]);
    expect(teamPlayers([g], "Away Club").map((p) => p.number)).toEqual(["5"]);
  });

  it("counts teams across games, the most games first", () => {
    const g2 = game("g2", "Third", "Home Club", [play(10, "2pt", 1, 1)]);
    expect(teamsInGames([g, g2])).toEqual([{ name: "Home Club", games: 2 }, { name: "Away Club", games: 1 }, { name: "Third", games: 1 }]);
  });

  it("tells a Profixio player from a Genius player with the same number", () => {
    const genius = play(10, "2pt", 1, 1);
    const profixio = { ...play(20, "2pt", 1, 1), player: { ...genius.player!, source: "profixio" } } as PlayByPlayEvent;
    const both = game("g3", "Home Club", "Away Club", [genius, profixio]);
    const keys = playersInGames([both]).map((p) => p.personId).sort();
    expect(keys).toEqual([String(genius.player!.playerId), `px:${genius.player!.playerId}`].sort());
    expect(highlightCandidates({ matchId: "g3", events: [genius, profixio] }, `px:${genius.player!.playerId}`)).toHaveLength(1);
  });
});

describe("the coach's kinds of video", () => {
  const events = [play(30, "2pt", 4, 1), play(120, "3pt", 7, 1), play(60, "2pt", 9, 1, { subType: "dunk" }), play(200, "block", 4, 1), play(250, "2pt", 5, 1, { scoreHome: 70, scoreAway: 60 })];
  const g = game("m1", "Home Club", "Away Club", events);
  const team = { kind: "team", teamName: "Home Club" } as const;
  const input = (who: Who, line: string) => [{
    game: { matchId: "m1", title: "Home Club – Away Club", date: "2026-11-20" },
    syncPoint: SYNC,
    candidates: subjectGames([g], who)[0].candidates,
    line,
    result: { home: "Home Club", away: "Away Club", score: "70–60" },
  }];
  let n = 0;
  const newId = () => `i${++n}`;

  it("a team recap keeps the game's order and ends on the result, its labels naming the player", () => {
    const doc = createProject({ preset: "team_recap", subject: team, games: input(whoOf(team), "Won 70–60"), framing: false, newId });
    const clips = doc.items.filter((i): i is HighlightClipItem => i.kind === "clip");
    expect(clips.map((c) => c.in)).toEqual([...clips.map((c) => c.in)].sort((a, b) => a - b));
    expect(doc.items.at(-1)).toMatchObject({ kind: "card", card: { type: "result", home: "Home Club", score: "70–60", ours: "home" } });
    const games = new Map<string, PlanGame>([["m1", { id: "m1", videoPath: "/v/m1.mp4", homeTeam: "Home Club", awayTeam: "Away Club", line: "Won 70–60", finalScore: "70–60" }]]);
    const cands = subjectGames([g], whoOf(team))[0].candidates;
    const plan = resolveProject(doc, { games, candidateOf: (k) => cands.find((c) => c.key === k), player: { name: "Home Club", number: null }, endCard: { line: "x", seconds: 2 } });
    const labels = plan.segments.flatMap((s) => (s.kind === "clip" && s.overlay?.kind === "label" ? [s.overlay.play] : []));
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.every((l) => /^#\d+ Player\d+ /.test(l))).toBe(true);
    expect(plan.segments.some((s) => s.kind === "card" && s.card.type === "result")).toBe(true);
  });

  it("a player of the game opens on their card: name, line and result", () => {
    const subject = { kind: "player", personKey: String(1104), name: "P Player4", number: "4", teamName: "Home Club" } as const;
    const doc = createProject({ preset: "potg", subject, games: input(whoOf(subject), "4 pts · 1 blk"), framing: false, newId });
    expect(doc.items[0]).toMatchObject({ kind: "card", card: { type: "potg", name: "#4 P Player4", line: "4 pts · 1 blk", result: "Home Club 70–60 Away Club" } });
    expect(doc.items.slice(1).every((i) => i.kind === "clip")).toBe(true);
  });
});
