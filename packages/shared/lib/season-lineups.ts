/**
 * A team's lineups over a season (docs/teams.md, "Lineups"): its fives, its
 * pairs and each player on and off the floor, added up from every game's
 * fives (`gameLineups`), so a season says what its games say. Every minute
 * counts, garbage time too (Leonard, 2026-12-10).
 *
 * Ratings are per 100 possessions and only from a minimum: a five or a pair
 * below it shows its minutes and raw plus-minus, never a rating. Five-man
 * samples are thin at ~20 games, which is why pairs and on/off sit beside
 * them.
 */
import type { PlayByPlayEvent } from "../types/match";
import { CLOSING_SECONDS, gameLineups, lineupKey, type Lineup } from "./game-lineups";

/** A five or a pair is listed from this many seconds together (Leonard, 2026-12-10: five minutes). */
export const LIST_MIN_SECONDS = 300;
/** A five is rated from this many possessions. */
export const LINEUP_MIN_POSS = 50;
/** A pair is rated from this many possessions. */
export const PAIR_MIN_POSS = 100;
/** A player's on/off is rated from this many possessions off the floor (and on). */
export const ONOFF_MIN_POSS = 50;
/** A game is close when the margin with five minutes left is at most this. */
export const CLOSE_GAME_MARGIN = 10;
/** A player is in the rotation from this many minutes a game. */
export const ROTATION_MINUTES = 10;

export interface SeasonGame {
  gameId: string;
  /** The team's side in this game: home is 1. */
  side: 1 | 2;
  events: readonly PlayByPlayEvent[];
}

/** What a group of players did together, over the games it played. */
export interface SeasonUnit {
  /** Sorted ascending: five ids for a five, two for a pair. */
  personIds: readonly number[];
  games: number;
  seconds: number;
  possessions: number;
  ptsFor: number;
  ptsAgainst: number;
  plusMinus: number;
  /** Points scored and allowed per 100 possessions, and the difference; null under the minimum. */
  offRtg: number | null;
  defRtg: number | null;
  net: number | null;
}

export interface SeasonFive extends SeasonUnit {
  starts: number;
  closes: number;
  /** The plays it was listed on, per game: what Watch opens. */
  eventIds: ReadonlyMap<string, readonly number[]>;
}

export interface PlayerOnOff {
  personId: number;
  games: number;
  seconds: number;
  on: { possessions: number; net: number | null };
  off: { possessions: number; net: number | null };
  /** On minus off; null when either side is under the minimum. */
  diff: number | null;
}

export interface SeasonLineups {
  /** Games with fives for this team. */
  games: number;
  fives: SeasonFive[];
  pairs: SeasonUnit[];
  players: PlayerOnOff[];
  /** The five that started most often. */
  starting: { personIds: readonly number[]; games: number } | null;
  /** The five that closed most of the close games, and how many close games there were. */
  closing: { personIds: readonly number[]; games: number; of: number } | null;
  /** Players averaging ROTATION_MINUTES a game or more. */
  rotation: number;
}

interface Sum {
  personIds: number[];
  games: Set<string>;
  seconds: number;
  possessions: number;
  ptsFor: number;
  ptsAgainst: number;
}

const per100 = (pts: number, poss: number) => (pts * 100) / poss;

function unitOf(s: Sum, min: number): SeasonUnit {
  const rated = s.possessions >= min && s.possessions > 0;
  const offRtg = rated ? per100(s.ptsFor, s.possessions) : null;
  const defRtg = rated ? per100(s.ptsAgainst, s.possessions) : null;
  return {
    personIds: s.personIds,
    games: s.games.size,
    seconds: s.seconds,
    possessions: s.possessions,
    ptsFor: s.ptsFor,
    ptsAgainst: s.ptsAgainst,
    plusMinus: s.ptsFor - s.ptsAgainst,
    offRtg,
    defRtg,
    net: offRtg !== null && defRtg !== null ? offRtg - defRtg : null,
  };
}

function pairsOf(ids: readonly number[]): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) out.push([ids[i], ids[j]]);
  return out;
}

const bySeconds = (a: { seconds: number }, b: { seconds: number }) => b.seconds - a.seconds;

/** A team's season of lineups from its games' plays. Games with no fives for the team are skipped. */
export function seasonLineups(games: readonly SeasonGame[]): SeasonLineups {
  const fives = new Map<string, Sum & { starts: number; closes: number; eventIds: Map<string, number[]> }>();
  const pairs = new Map<string, Sum>();
  const players = new Map<number, { games: Set<string>; seconds: number; on: Sum }>();
  const team: Sum = { personIds: [], games: new Set(), seconds: 0, possessions: 0, ptsFor: 0, ptsAgainst: 0 };
  const sumOf = (personIds: number[]): Sum => ({ personIds, games: new Set(), seconds: 0, possessions: 0, ptsFor: 0, ptsAgainst: 0 });
  const add = (s: Sum, l: Lineup, gameId: string) => {
    s.games.add(gameId);
    s.seconds += l.seconds;
    // A game without a score counts its time but not its possessions, so ratings only see games with points.
    if (l.ptsFor === null || l.ptsAgainst === null) return;
    s.possessions += l.possessions;
    s.ptsFor += l.ptsFor;
    s.ptsAgainst += l.ptsAgainst;
  };

  let closeGames = 0;
  const closers = new Map<string, number>();
  for (const game of games) {
    const g = gameLineups(game.events);
    const lineups = game.side === 1 ? g.home : g.away;
    if (lineups.length === 0) continue;
    const close = g.lateMargin !== null && Math.abs(g.lateMargin) <= CLOSE_GAME_MARGIN;
    if (close) closeGames++;

    for (const l of lineups) {
      const key = lineupKey(l.personIds);
      let five = fives.get(key);
      if (!five) {
        five = { ...sumOf([...l.personIds]), starts: 0, closes: 0, eventIds: new Map() };
        fives.set(key, five);
      }
      add(five, l, game.gameId);
      if (l.started) five.starts++;
      if (l.closed && close) closers.set(key, (closers.get(key) ?? 0) + 1);
      five.eventIds.set(game.gameId, [...(five.eventIds.get(game.gameId) ?? []), ...l.eventIds]);
      add(team, l, game.gameId);

      for (const pair of pairsOf(l.personIds)) {
        const pk = pair.join(",");
        let s = pairs.get(pk);
        if (!s) pairs.set(pk, (s = sumOf(pair)));
        add(s, l, game.gameId);
      }
      for (const id of l.personIds) {
        let p = players.get(id);
        if (!p) players.set(id, (p = { games: new Set(), seconds: 0, on: sumOf([id]) }));
        if (l.seconds > 0) p.games.add(game.gameId);
        p.seconds += l.seconds;
        add(p.on, l, game.gameId);
      }
    }
  }

  const seasonFives: SeasonFive[] = [...fives.values()]
    .map((f) => ({
      ...unitOf(f, LINEUP_MIN_POSS),
      starts: f.starts,
      closes: closers.get(lineupKey(f.personIds)) ?? 0,
      eventIds: f.eventIds,
    }))
    .sort(bySeconds);

  const netOf = (pf: number, pa: number, poss: number) => (poss >= ONOFF_MIN_POSS && poss > 0 ? per100(pf, poss) - per100(pa, poss) : null);
  const onOff: PlayerOnOff[] = [...players.entries()]
    .map(([personId, p]) => {
      const offPoss = team.possessions - p.on.possessions;
      const on = netOf(p.on.ptsFor, p.on.ptsAgainst, p.on.possessions);
      const off = netOf(team.ptsFor - p.on.ptsFor, team.ptsAgainst - p.on.ptsAgainst, offPoss);
      return {
        personId,
        games: p.games.size,
        seconds: p.seconds,
        on: { possessions: p.on.possessions, net: on },
        off: { possessions: offPoss, net: off },
        diff: on !== null && off !== null ? on - off : null,
      };
    })
    .sort(bySeconds);

  const most = <T extends { personIds: readonly number[] }>(list: readonly T[], count: (t: T) => number) =>
    list.reduce<T | null>((best, t) => (count(t) > (best ? count(best) : 0) ? t : best), null);
  const starter = most(seasonFives, (f) => f.starts);
  const closer = most(seasonFives, (f) => f.closes);

  return {
    games: team.games.size,
    fives: seasonFives,
    pairs: [...pairs.values()].map((p) => unitOf(p, PAIR_MIN_POSS)).sort(bySeconds),
    players: onOff,
    starting: starter ? { personIds: starter.personIds, games: starter.starts } : null,
    closing: closer ? { personIds: closer.personIds, games: closer.closes, of: closeGames } : null,
    rotation: onOff.filter((p) => p.games > 0 && p.seconds / p.games >= ROTATION_MINUTES * 60).length,
  };
}

/** Whether a unit has enough possessions to be rated: what the table shows before "Show all". */
export const isRated = (u: Pick<SeasonUnit, "net">) => u.net !== null;

/** Seconds of closing stretch, re-exported for copy that names it. */
export const CLOSING_MINUTES = CLOSING_SECONDS / 60;
