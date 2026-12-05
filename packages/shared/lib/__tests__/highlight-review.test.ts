import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent, SyncPoint } from "../../types/match";
import { highlightCandidates } from "../highlight-picks";
import { planSequenceItems, resolveProject, type PlanGame } from "../highlight-export-plan";
import { createProject, setLabels, type HighlightClipItem, type HighlightProjectDoc } from "../highlight-project";
import { bestClipId, bestReplayOn, clipPosterTime, gameSoundOn, nextBestPlays, setBestReplay, setGameSound } from "../highlight-review";

const T0 = Date.UTC(2026, 10, 20, 18, 0, 0);
const SYNC = { syncVideoTime: 100, syncRealWorldTime: new Date(T0).toISOString() } as SyncPoint;
let id = 1;
function play(sec: number, type: string, over: Partial<PlayByPlayEvent> = {}): PlayByPlayEvent {
  return {
    eventId: id++, type, subType: "jumpshot", period: 1, gameClockTime: "05:00", realWorldTime: new Date(T0 + sec * 1000).toISOString(),
    isSuccessful: 1, player: { playerId: 77, pno: 7, firstName: "Probe", familyName: "Player", teamNumber: 1 },
    eventTeam: null, qualifiers: [], scoreHome: 10, scoreAway: 8, ...over,
  };
}

// Eight plays, so a game recap (4 to 10, about 30 s) leaves some out.
const events = [
  play(60, "3pt"),
  play(120, "2pt", { subType: "dunk" }),
  play(200, "2pt"),
  play(260, "block"),
  play(320, "2pt"),
  play(380, "3pt"),
  play(440, "2pt"),
  play(500, "steal"),
];
const candidates = highlightCandidates({ matchId: "m1", events }, 77);
const plays = candidates.map((c) => ({ key: c.key, candidate: c }));
const scoreOf = (k: string) => candidates.find((c) => c.key === k)?.score;
let n = 0;

function project(): HighlightProjectDoc {
  return createProject({
    preset: "game_recap",
    subject: { kind: "player", personKey: "77", name: "Probe Player", number: "7", teamName: "Home Club" },
    games: [{ game: { matchId: "m1", title: "Home Club – Away Club", date: "2026-11-20" }, syncPoint: SYNC, candidates }],
    framing: false,
    newId: () => `c${++n}`,
  });
}
const clipsOf = (doc: HighlightProjectDoc) => doc.items.filter((i): i is HighlightClipItem => i.kind === "clip");

describe("more of your plays", () => {
  it("offers the best plays not in the video yet, best first, at most n", () => {
    const doc = project();
    const inVideo = new Set(clipsOf(doc).map((c) => c.source.playKey));
    const more = nextBestPlays(doc, plays, () => true, 2);
    expect(more.length).toBeLessThanOrEqual(2);
    expect(more.every((p) => !inVideo.has(p.key))).toBe(true);
    const scores = more.map((p) => p.candidate.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it("leaves out plays that can't be placed, and plays with no candidate", () => {
    const doc = project();
    const all = nextBestPlays(doc, plays, () => true, 10);
    const none = nextBestPlays(doc, plays, () => false, 10);
    expect(none).toEqual([]);
    expect(nextBestPlays(doc, [...plays, { key: "m1:999", candidate: null }], () => true, 10)).toEqual(all);
  });

  it("gives a tie to the later play, as the suggestions do", () => {
    const doc = { ...project(), items: [] };
    const twos = nextBestPlays(doc, plays, () => true, 10).filter((p) => p.candidate.kind === "two");
    const times = twos.map((p) => Date.parse(p.candidate.anchor.realWorldTime!));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });
});

describe("the slow-mo replay of the best play", () => {
  it("goes on the highest-scored clip, not the first", () => {
    const doc = project();
    const best = bestClipId(doc, scoreOf);
    const top = Math.max(...clipsOf(doc).map((c) => scoreOf(c.source.playKey!) ?? 0));
    expect(scoreOf(clipsOf(doc).find((c) => c.id === best)!.source.playKey!)).toBe(top);
  });

  it("switches on and off, and reads as on only when that clip has one", () => {
    const doc = project();
    expect(bestReplayOn(doc, scoreOf)).toBe(false);
    const on = setBestReplay(doc, true, scoreOf);
    expect(bestReplayOn(on, scoreOf)).toBe(true);
    expect(clipsOf(on).filter((c) => c.replay).map((c) => c.id)).toEqual([bestClipId(doc, scoreOf)]);
    expect(setBestReplay(on, true, scoreOf)).toBe(on);
    const off = setBestReplay(on, false, scoreOf);
    expect(clipsOf(off).some((c) => c.replay)).toBe(false);
  });

  it("falls back to the first clip when no clip has a score (cuts)", () => {
    const doc = project();
    expect(bestClipId(doc, () => undefined)).toBe(clipsOf(doc)[0].id);
    expect(bestClipId({ ...doc, items: [] }, scoreOf)).toBeNull();
  });
});

describe("game sound", () => {
  it("goes off and comes back at full level, or at the level it had", () => {
    const doc = project();
    expect(gameSoundOn(doc)).toBe(true);
    const off = setGameSound(doc, false);
    expect(off.audio.gameVolume).toBe(0);
    expect(gameSoundOn(off)).toBe(false);
    expect(setGameSound(off, true).audio.gameVolume).toBe(1);
    const quiet = { ...doc, audio: { gameVolume: 0.4 } };
    expect(setGameSound(quiet, true)).toBe(quiet);
  });
});

describe("the review's switches", () => {
  const game: PlanGame = { id: "m1", videoPath: "/games/m1.mp4", homeTeam: "Home Club", awayTeam: "Away Club", line: "9 pts", finalScore: "70–60" };
  const ctx = {
    games: new Map([["m1", game]]),
    candidateOf: (k: string) => candidates.find((c) => c.key === k),
    player: { name: "Probe Player", number: "7" },
    endCard: { line: "Clipped automatically with", seconds: 2 },
  };
  const items = (doc: HighlightProjectDoc) => JSON.stringify(planSequenceItems(resolveProject(doc, ctx)));

  it("text and game sound leave what plays alone, so the preview keeps playing", () => {
    const doc = project();
    expect(items(setLabels(doc, false))).toBe(items(doc));
    expect(items(setGameSound(doc, false))).toBe(items(doc));
  });
});

describe("a clip's poster", () => {
  it("is just before the play, inside the clip", () => {
    const clip = clipsOf(project())[0];
    const at = clipPosterTime(clip);
    expect(at).toBeGreaterThanOrEqual(clip.in);
    expect(at).toBeLessThanOrEqual(clip.out);
    expect(at).toBeCloseTo((clip.source.anchorAt ?? 0) - 0.8, 5);
  });
});

describe("the games a project cuts from", () => {
  it("are its games and every clip's game, once each", async () => {
    const { projectGameIds, customClip, addClip } = await import("../highlight-project");
    const doc = addClip(project(), customClip("m2", 10, 16, null, "cut-m2"));
    expect(projectGameIds(doc)).toEqual(["m1", "m2"]);
  });
});

describe("a video made from a playlist's clips", () => {
  it("is read back with its subject, kind and origin", async () => {
    const { parseProject } = await import("../highlight-project");
    const doc = { ...project(), subject: { kind: "clips" as const }, preset: "custom" as const, origin: { kind: "playlist" as const, id: "pl1", name: "Defence" } };
    const back = parseProject(JSON.parse(JSON.stringify(doc)));
    expect(back?.subject).toEqual({ kind: "clips" });
    expect(back?.preset).toBe("custom");
    expect(back?.origin).toEqual({ kind: "playlist", id: "pl1", name: "Defence" });
    expect(parseProject({ ...doc, subject: { kind: "nobody" } })).toBeNull();
  });

  it("lists every play of either team, one per event, with a candidate where a basket, block or steal is", async () => {
    const { subjectPlays } = await import("../highlight-games");
    const other = play(130, "turnover", { isSuccessful: 0, player: { playerId: 12, pno: 12, firstName: "Away", familyName: "Guard", teamNumber: 2 } });
    const plays = subjectPlays({ id: "m1", events: [...events, other] }, { kind: "all" });
    expect(plays.map((p) => p.key)).toEqual([...events, other].map((e) => `m1:${e.eventId}`).sort((a, b) => plays.findIndex((p) => p.key === a) - plays.findIndex((p) => p.key === b)));
    const turnover = plays.find((p) => p.anchor.eventId === other.eventId)!;
    expect(turnover).toMatchObject({ kind: "other", candidate: null });
    const dunk = plays.find((p) => p.kind === "dunk")!;
    expect(dunk.candidate?.key).toBe(dunk.key);
  });

  it("frames the stretch that ends just after its play", async () => {
    const { framingWindow } = await import("../highlight-games");
    expect(framingWindow({ in: 90, out: 103, source: { anchorAt: 100 } })).toEqual({ start: 102.5 - 10.75, end: 102.5 });
    expect(framingWindow({ in: 98, out: 101, source: { anchorAt: 100 } })).toEqual({ start: 98, end: 101 });
    expect(framingWindow({ in: 10, out: 14, source: { anchorAt: null } })).toEqual({ start: 10, end: 14 });
    // Trimmed to start after its play: never backwards.
    expect(framingWindow({ in: 110, out: 115, source: { anchorAt: 100 } })).toEqual({ start: 110, end: 115 });
  });

  it("ends without the end card when the plan says so", () => {
    const game: PlanGame = { id: "m1", videoPath: "/games/m1.mp4", homeTeam: "Home Club", awayTeam: "Away Club", line: "", finalScore: "70–60" };
    const plan = resolveProject(project(), { games: new Map([["m1", game]]), candidateOf: () => undefined, player: { name: "", number: null }, endCard: null });
    expect(plan.segments.some((s) => s.kind === "end")).toBe(false);
  });
});
