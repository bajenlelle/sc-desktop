import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent, SyncPoint } from "../../types/match";
import { highlightCandidates } from "../highlight-picks";
import type { MyGame } from "../highlight-games";
import { createProject, projectSeconds, type HighlightSubject, type ProjectGameInput } from "../highlight-project";
import { gameSuggestions, madeGameIds } from "../highlight-suggestions";
import { HIGHLIGHT_END_CARD_SECONDS } from "../highlight-render";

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
const subject: HighlightSubject = { kind: "player", personKey: "77", name: "Probe Player", number: "7", teamName: "Home Club" };

function game(gameId: string, date: string, events: PlayByPlayEvent[], synced = true): { my: MyGame; input: ProjectGameInput } {
  const candidates = highlightCandidates({ matchId: gameId, events }, 77);
  return {
    my: { id: gameId, date, homeTeam: "Home Club", awayTeam: "Away Club", line: "9 pts", points: 9, candidates, score: candidates.reduce((s, c) => s + c.score, 0), synced },
    input: { game: { matchId: gameId, title: "Home Club – Away Club", date }, syncPoint: synced ? SYNC : undefined, candidates },
  };
}

const big = game("g-big", "2026-11-20", [play(60, "3pt"), play(120, "2pt", { subType: "dunk" }), play(200, "2pt"), play(260, "block"), play(320, "3pt")]);
const small = game("g-small", "2026-11-27", [play(60, "2pt"), play(120, "2pt")]);
const unsynced = game("g-unsynced", "2026-11-28", [play(60, "3pt")], false);
const empty = game("g-empty", "2026-11-29", []);
const all = [empty, unsynced, small, big];
const inputOf = (gid: string) => all.find((g) => g.input.game.matchId === gid)?.input ?? null;

describe("suggestions from the games", () => {
  const run = (made = new Set<string>(), missing = new Set<string>()) =>
    gameSuggestions({ games: all.map((g) => g.my), inputOf, subject, preset: "game_recap", missingVideo: missing, made });

  it("offers each usable game, the best first, and the best is the hero", () => {
    const s = run();
    expect(s.ready.map((r) => r.game.id)).toEqual(["g-big", "g-small"]);
    expect(s.heroId).toBe("g-big");
  });

  it("says what the click makes: the same plays and length as createProject", () => {
    const s = run();
    let n = 0;
    const doc = createProject({ preset: "game_recap", subject, games: [big.input], framing: false, newId: () => `x${++n}` });
    expect(s.ready[0].plays).toBe(doc.items.filter((i) => i.kind === "clip").length);
    expect(s.ready[0].seconds).toBeCloseTo(projectSeconds(doc) + HIGHLIGHT_END_CARD_SECONDS, 5);
    expect(s.ready[0].best.kind).toBe("dunk");
    expect(s.ready[0].posterAt).not.toBeNull();
  });

  it("says why a game can't make one", () => {
    const s = run(new Set(), new Set(["g-small"]));
    expect(Object.fromEntries(s.blocked.map((b) => [b.game.id, b.reason]))).toEqual({ "g-empty": "no_plays", "g-unsynced": "not_synced", "g-small": "video_missing" });
  });

  it("leaves out a game that has its highlight already", () => {
    const s = run(new Set(["g-big"]));
    expect(s.ready.map((r) => r.game.id)).toEqual(["g-small"]);
    expect(s.heroId).toBe("g-small");
  });
});

describe("the games that have their highlight", () => {
  it("counts a one-game highlight of the same kind and subject only", () => {
    let n = 0;
    const mk = (preset: "game_recap" | "mix", s: HighlightSubject, games: ProjectGameInput[]) =>
      ({ content: createProject({ preset, subject: s, games, framing: false, newId: () => `y${++n}` }) });
    const other: HighlightSubject = { ...subject, personKey: "88" } as HighlightSubject;
    const projects = [mk("game_recap", subject, [big.input]), mk("game_recap", other, [small.input]), mk("mix", subject, [small.input, big.input])];
    expect([...madeGameIds(projects, "game_recap", subject)]).toEqual(["g-big"]);
  });
});
