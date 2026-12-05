/**
 * The Highlights page's data, from the games a space has imported: who played in them (for "Who are you?" and a
 * coach's choice of player), which teams, which games the subject (a player, or a whole team) played in and how
 * (their line or the result, how good their plays are), and where each suggested play sits in the game's video.
 * Players are told apart by `personKey` (events.ts): Genius and Profixio ids come from the same range. Pure; the
 * page loads the games and their plays.
 */
import type { PlayByPlayEvent, StoredMatch, SyncPoint } from "../types/match";
import { computeVideoTime } from "./clip-timing";
import { isBookkeepingEvent, personKey, playerName } from "./events";
import { FRAME_MAX, FRAME_SAMPLE_FPS } from "./highlight-framing";
import { highlightCandidates, type HighlightCandidate, type HighlightKind, type PlaysOf } from "./highlight-picks";
import { pbpLine } from "./pbp-line";

export interface GamePlayer {
  personId: string;
  name: string;
  number: string | null;
  teamName: string;
  /** How many of the games they appear in. */
  games: number;
  /** Their plays in these games that a highlight can show (`subjectPlays`): every suggestion, assist and rebound. */
  plays: number;
}

type GameWithEvents = Pick<StoredMatch, "id" | "date" | "homeTeam" | "awayTeam" | "syncPoint" | "videoUrl"> & { events: PlayByPlayEvent[] };

/** Everyone with a play in these games, the most games first, then the most plays, then by name. */
export function playersInGames(games: GameWithEvents[]): GamePlayer[] {
  return collectPlayers(games, () => true);
}

/** The players whose plays `keep` accepts, counted over whole games (a steal's basket and an and-one read the game). */
function collectPlayers(games: GameWithEvents[], keep: (g: GameWithEvents, e: PlayByPlayEvent) => boolean): GamePlayer[] {
  const byId = new Map<string, GamePlayer>();
  for (const g of games) {
    const seen = new Set<string>();
    for (const e of g.events) {
      const id = personKey(e);
      if (!e.player || !id) continue;
      if (seen.has(id) || !keep(g, e)) continue;
      seen.add(id);
      const teamName = e.eventTeam?.teamName || (e.player.teamNumber === 2 ? g.awayTeam.name : g.homeTeam.name);
      const plays = subjectPlays(g, id).length;
      const p = byId.get(id);
      if (p) {
        p.games += 1;
        p.plays += plays;
      } else {
        byId.set(id, { personId: id, name: playerName(e), number: e.player.pno ? String(e.player.pno) : null, teamName, games: 1, plays });
      }
    }
  }
  return [...byId.values()].sort((a, b) => b.games - a.games || b.plays - a.plays || a.name.localeCompare(b.name));
}

/**
 * Which team in these games is the account's own: the one in the most of them. A tie (one game, say) can't tell, so
 * it goes to `preferred` (the space's "Your team", by its name in the games) when that is one of the tied, else null.
 */
export function ownTeamGuess(games: readonly Pick<GameWithEvents, "homeTeam" | "awayTeam">[], preferred?: string | null): string | null {
  const teams = teamsInGames(games);
  if (teams.length === 0) return null;
  const top = teams.filter((t) => t.games === teams[0].games);
  if (top.length === 1) return top[0].name;
  return preferred && top.some((t) => t.name === preferred) ? preferred : null;
}

export interface MyGame {
  id: string;
  date: string;
  homeTeam: string;
  awayTeam: string;
  /** "22 pts · 17 reb". */
  line: string;
  points: number;
  candidates: HighlightCandidate[];
  /** The sum of the candidates' scores: how good a game it was for highlights. */
  score: number;
  /** The game has a sync point, so its plays can be found in the video. */
  synced: boolean;
}

/**
 * Whose highlight: one player (by `personKey`), a whole team (by its name in the games), or everyone's plays (a video
 * made from a playlist's clips, which may hold any player of either team).
 */
export type Who = { kind: "player"; personKey: string } | { kind: "team"; teamName: string } | { kind: "all" };

/** The team's side in a game (1 home, 2 away), or null when it didn't play in it. */
export function teamSide(game: Pick<GameWithEvents, "homeTeam" | "awayTeam">, teamName: string): 1 | 2 | null {
  return game.homeTeam.name === teamName ? 1 : game.awayTeam.name === teamName ? 2 : null;
}

/** The test for the subject's plays in one game, or null when the subject has none there. */
export function playsOfIn(game: Pick<GameWithEvents, "homeTeam" | "awayTeam" | "events">, who: Who): PlaysOf | null {
  if (who.kind === "all") return () => true;
  if (who.kind === "player") return game.events.some((e) => personKey(e) === who.personKey) ? who.personKey : null;
  const side = teamSide(game, who.teamName);
  return side === null ? null : (e: PlayByPlayEvent) => e.player?.teamNumber === side;
}

/** The final score from the team's side: "Won 78–60", "Lost 60–78", "78–78"; null without a score. */
export function teamResult(game: Pick<GameWithEvents, "homeTeam" | "awayTeam" | "events">, teamName: string): { line: string; points: number } | null {
  const side = teamSide(game, teamName);
  if (side === null) return null;
  for (let i = game.events.length - 1; i >= 0; i--) {
    const e = game.events[i];
    if (e.scoreHome == null || e.scoreAway == null || (e.scoreHome === 0 && e.scoreAway === 0)) continue;
    const us = side === 1 ? e.scoreHome : e.scoreAway;
    const them = side === 1 ? e.scoreAway : e.scoreHome;
    return { line: `${us > them ? "Won " : us < them ? "Lost " : ""}${us}–${them}`, points: us };
  }
  return null;
}

/** The games the subject has plays in (a team: the games it played), newest first, with their line or result. */
export function subjectGames(games: GameWithEvents[], who: Who): MyGame[] {
  const out: MyGame[] = [];
  for (const g of games) {
    const of = playsOfIn(g, who);
    if (of === null) continue;
    let line: string;
    let points: number;
    if (who.kind === "player") {
      const l = pbpLine(g.events, who.personKey, "genius");
      const parts = [`${l.pts} pts`];
      const reb = (l.oreb ?? 0) + (l.dreb ?? 0);
      if (reb >= 5) parts.push(`${reb} reb`);
      if ((l.ast ?? 0) >= 4) parts.push(`${l.ast} ast`);
      line = parts.join(" · ");
      points = l.pts;
    } else if (who.kind === "all") {
      line = "";
      points = 0;
    } else {
      const r = teamResult(g, who.teamName);
      line = r?.line ?? "";
      points = r?.points ?? 0;
    }
    const candidates = highlightCandidates({ matchId: g.id, events: g.events }, of);
    out.push({
      id: g.id,
      date: g.date,
      homeTeam: g.homeTeam.name,
      awayTeam: g.awayTeam.name,
      line,
      points,
      candidates,
      score: candidates.reduce((s, c) => s + c.score, 0),
      synced: !!g.syncPoint,
    });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** The games the player has plays in, newest first. */
export function myGames(games: GameWithEvents[], personId: string): MyGame[] {
  return subjectGames(games, { kind: "player", personKey: personId });
}

/** The team's players in these games (by the side it played on in each), the most games first, then the most plays. */
export function teamPlayers(games: GameWithEvents[], teamName: string): GamePlayer[] {
  return collectPlayers(games, (g, e) => {
    const side = teamSide(g, teamName);
    return side !== null && e.player?.teamNumber === side;
  }).map((p) => ({ ...p, teamName }));
}

/** The teams in these games, the most games first, then by name. */
export function teamsInGames(games: readonly Pick<GameWithEvents, "homeTeam" | "awayTeam">[]): { name: string; games: number }[] {
  const count = new Map<string, number>();
  for (const g of games) for (const n of [g.homeTeam.name, g.awayTeam.name]) count.set(n, (count.get(n) ?? 0) + 1);
  return [...count].map(([name, games]) => ({ name, games })).sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));
}

/** The game to start with: the best one for highlights that can be found in its video. */
export function bestGameId(games: MyGame[]): string | null {
  const usable = games.filter((g) => g.synced && g.candidates.length > 0);
  if (usable.length === 0) return null;
  return usable.reduce((best, g) => (g.score > best.score ? g : best)).id;
}

/** Seconds before the clip's first play and after its anchor that the framing looks at. */
const BEFORE_S = 5;
const AFTER_S = 2.5;
/** The longest window one framing call takes. */
const MAX_WINDOW_S = (FRAME_MAX - 1) / FRAME_SAMPLE_FPS;

/**
 * Where the candidate sits in the game's video: from 5 s before its first play to 2.5 s after the play it's built
 * around (a basket is entered in the feed a moment after it goes in), at most 10.75 s, keeping the end. Null when
 * the game isn't synced.
 */
export function candidateWindow(c: HighlightCandidate, sync: SyncPoint | undefined): { start: number; end: number } | null {
  if (!sync) return null;
  const first = computeVideoTime(c.events[0], sync);
  const anchor = computeVideoTime(c.anchor, sync);
  if (first == null || anchor == null) return null;
  const end = anchor + AFTER_S;
  const start = Math.max(0, first - BEFORE_S, end - MAX_WINDOW_S);
  return { start, end };
}

/** What a play in the Plays panel is: a suggestion's kind, an assist or a rebound, or (everyone's plays) any other. */
export type SubjectPlayKind = HighlightKind | "assist" | "rebound" | "other";

/** A play of the subject's that can go in a highlight: every suggestion, plus their assists and rebounds. */
export interface SubjectPlay {
  /** The suggestion's key, or `${matchId}:${eventId}`: stable across rebuilds. */
  key: string;
  matchId: string;
  kind: SubjectPlayKind;
  anchor: PlayByPlayEvent;
  /** The suggestion it is, with its score; null for an assist or a rebound. */
  candidate: HighlightCandidate | null;
}

const wall = (e: PlayByPlayEvent) => (e.realWorldTime ? Date.parse(e.realWorldTime) : Number.NaN);

/** Every play of the subject's (a player by `personKey`, or a team) in the game that a highlight can show, in game order. */
export function subjectPlays(game: Pick<GameWithEvents, "id" | "events"> & Partial<Pick<GameWithEvents, "homeTeam" | "awayTeam">>, who: string | Who): SubjectPlay[] {
  const w: Who = typeof who === "string" ? { kind: "player", personKey: who } : who;
  if (w.kind === "all") return everyPlay(game);
  const of = w.kind === "player" ? w.personKey : game.homeTeam && game.awayTeam ? playsOfIn({ homeTeam: game.homeTeam, awayTeam: game.awayTeam, events: game.events }, w) : null;
  if (of === null) return [];
  const mine = typeof of === "function" ? (e: PlayByPlayEvent) => !!e.player && of(e) : (e: PlayByPlayEvent) => personKey(e) === String(of);
  const candidates = highlightCandidates({ matchId: game.id, events: game.events }, of);
  const covered = new Set(candidates.flatMap((c) => c.events.map((e) => e.eventId)));
  const plays: SubjectPlay[] = candidates.map((c) => ({ key: c.key, matchId: game.id, kind: c.kind, anchor: c.anchor, candidate: c }));
  for (const e of game.events) {
    if (!mine(e) || covered.has(e.eventId) || isBookkeepingEvent(e) || !Number.isFinite(wall(e))) continue;
    if (e.type !== "assist" && e.type !== "rebound") continue;
    plays.push({ key: `${game.id}:${e.eventId}`, matchId: game.id, kind: e.type, anchor: e, candidate: null });
  }
  return plays.sort((a, b) => a.anchor.period - b.anchor.period || wall(a.anchor) - wall(b.anchor) || a.anchor.eventId - b.anchor.eventId);
}

/**
 * Every play of the game a video can show, one per event (a steal and the basket after it are two): what a video
 * made from a playlist's clips lists, since its clips may be any player's. A made basket, a block or a steal carries
 * its own candidate (its score, and what framing follows); everything else is "other".
 */
function everyPlay(game: Pick<GameWithEvents, "id" | "events">): SubjectPlay[] {
  const plays: SubjectPlay[] = [];
  for (const e of game.events) {
    if (!e.player || isBookkeepingEvent(e) || !Number.isFinite(wall(e))) continue;
    const key = `${game.id}:${e.eventId}`;
    const candidate = CANDIDATE_TYPES.has(e.type) ? (highlightCandidates({ matchId: game.id, events: game.events }, (x) => x.eventId === e.eventId)[0] ?? null) : null;
    const kind: SubjectPlayKind = candidate ? candidate.kind : e.type === "assist" || e.type === "rebound" ? e.type : "other";
    plays.push({ key, matchId: game.id, kind, anchor: e, candidate: candidate ? { ...candidate, key } : null });
  }
  return plays.sort((a, b) => a.anchor.period - b.anchor.period || wall(a.anchor) - wall(b.anchor) || a.anchor.eventId - b.anchor.eventId);
}
const CANDIDATE_TYPES = new Set(["2pt", "3pt", "block", "steal"]);

/**
 * The stretch of a clip its framing looks at: at most the frames one framing call takes, ending a little after its
 * play (the shot lands there), inside the clip. A clip from a playlist starts long before its play; the first frames
 * of it would stop before the shot.
 */
export function framingWindow(clip: { in: number; out: number; source: { anchorAt: number | null } }): { start: number; end: number } {
  const end = clip.source.anchorAt != null ? Math.min(clip.out, clip.source.anchorAt + AFTER_S) : clip.out;
  // A clip trimmed to start after its play: its own first frames.
  if (end <= clip.in) return { start: clip.in, end: Math.min(clip.out, clip.in + MAX_WINDOW_S) };
  return { start: Math.max(clip.in, end - MAX_WINDOW_S), end };
}

/** Where a single play sits in the video: the same window a suggestion gets, around that one play. */
export function eventWindow(e: PlayByPlayEvent, sync: SyncPoint | undefined): { start: number; end: number } | null {
  if (!sync) return null;
  const at = computeVideoTime(e, sync);
  if (at == null) return null;
  const end = at + AFTER_S;
  return { start: Math.max(0, at - BEFORE_S, end - MAX_WINDOW_S), end };
}

/** The play nearest a second of the video, and its second: what a clip cut by hand follows when the sync changes. */
export function nearestPlay(events: readonly PlayByPlayEvent[], sync: SyncPoint | undefined, t: number): { eventId: number; at: number } | null {
  if (!sync) return null;
  let best: { eventId: number; at: number } | null = null;
  for (const e of events) {
    if (isBookkeepingEvent(e)) continue;
    const at = computeVideoTime(e, sync);
    if (at == null) continue;
    if (!best || Math.abs(at - t) < Math.abs(best.at - t)) best = { eventId: e.eventId, at };
  }
  return best;
}
