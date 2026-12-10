/**
 * The fives a team used and how long each was on the floor, from the five
 * ids the feed puts on every play (Genius imports since September 2026).
 * Time is the game clock's, exact to the gap between two plays: the stretch
 * between two plays belongs to the five on the later one, the period's start
 * to the first play's five and its end to the last one's. Plays that list no
 * five change nothing.
 *
 * Points are the score's change while the five was on; possessions are the
 * box score's one formula (`possessionsOf`), counted from the plays the five
 * was listed on, at both ends, and averaged. So a team's fives add up to its
 * box score. One game is described, not rated: nothing here is per 100.
 */
import type { PlayByPlayEvent } from "../types/match";
import { playPossessionInputs, possessionsOf, type PossessionInputs } from "./game-box";
import { clockSeconds, gameFlow, periodLengthSeconds } from "./game-flow";

/** A stretch on the floor, in seconds since the game's start. */
export interface LineupStint {
  start: number;
  end: number;
}

export interface Lineup {
  side: 1 | 2;
  /** Sorted ascending. */
  personIds: readonly number[];
  seconds: number;
  /** The score change for the team while the five was on; null when the game has no score. */
  plusMinus: number | null;
  /** Points scored and allowed while the five was on; null when the game has no score. */
  ptsFor: number | null;
  ptsAgainst: number | null;
  /** Possessions while the five was on: the mean of both ends. */
  possessions: number;
  /** When it was on, in game order; touching stretches are one. */
  stints: readonly LineupStint[];
  /** On the floor for the side's first play of the game. */
  started: boolean;
  /** Played the most of the last five minutes of the fourth quarter and overtime. */
  closed: boolean;
  eventIds: readonly number[];
}

/** A period on the game's timeline. */
export interface LineupPeriod {
  period: number;
  start: number;
  length: number;
}

export interface GameLineups {
  home: Lineup[];
  away: Lineup[];
  /** The periods played, for drawing when a five was on. */
  periods: readonly LineupPeriod[];
  /** Home minus away with five minutes left in the fourth; null without a score or a fourth. */
  lateMargin: number | null;
}

/** A five shown in the table plays at least this long. */
export const LINEUP_MIN_SECONDS = 120;
/** How many fives the table shows before "Show all". */
export const LINEUPS_SHOWN = 8;
/** The closing stretch: the last five minutes of the fourth, and every overtime. */
export const CLOSING_SECONDS = 300;

export const lineupKey = (personIds: readonly number[]) => [...personIds].sort((a, b) => a - b).join(",");

const EMPTY: PossessionInputs = { fga: 0, oreb: 0, tov: 0, fta: 0 };
const addInputs = (a: PossessionInputs, b: PossessionInputs): PossessionInputs => ({
  fga: a.fga + b.fga,
  oreb: a.oreb + b.oreb,
  tov: a.tov + b.tov,
  fta: a.fta + b.fta,
});

/** Fives by time on the floor, longest first. Empty when the game has no fives. */
export function gameLineups(events: readonly PlayByPlayEvent[]): GameLineups {
  const flow = gameFlow(events);
  const hasScore = flow.scores.length > 0;

  // The periods played, end to end.
  const periodNumbers = [...new Set(flow.order.map((e) => e.period))].filter((p) => p > 0).sort((a, b) => a - b);
  const periods: LineupPeriod[] = [];
  let at = 0;
  for (let p = 1; p <= (periodNumbers.at(-1) ?? 0); p++) {
    const length = periodLengthSeconds(flow.order, p);
    periods.push({ period: p, start: at, length });
    at += length;
  }
  const startOf = new Map(periods.map((p) => [p.period, p]));
  const fourth = startOf.get(4);
  const closingFrom = fourth ? fourth.start + fourth.length - CLOSING_SECONDS : Infinity;

  // The margin with five minutes left: the score after the last play before then.
  let lateMargin: number | null = null;
  if (hasScore && fourth) {
    lateMargin = 0;
    flow.order.forEach((e, i) => {
      const p = startOf.get(e.period);
      const clock = clockSeconds(e);
      if (!p || clock < 0 || p.start + p.length - clock > closingFrom) return;
      lateMargin = flow.scores[i].home - flow.scores[i].away;
    });
  }

  const out: GameLineups = { home: [], away: [], periods, lateMargin };
  for (const side of [1, 2] as const) {
    const byKey = new Map<
      string,
      { personIds: number[]; seconds: number; pf: number; pa: number; own: PossessionInputs; opp: PossessionInputs; stints: LineupStint[]; eventIds: number[]; closing: number }
    >();
    const fiveOf = (e: PlayByPlayEvent) => (side === 1 ? e.onCourtHome : e.onCourtAway);
    const entry = (ids: readonly number[]) => {
      const key = lineupKey(ids);
      let found = byKey.get(key);
      if (!found) {
        found = { personIds: [...ids].sort((a, b) => a - b), seconds: 0, pf: 0, pa: 0, own: EMPTY, opp: EMPTY, stints: [], eventIds: [], closing: 0 };
        byKey.set(key, found);
      }
      return found;
    };
    const onFloor = (five: ReturnType<typeof entry>, start: number, end: number) => {
      if (end <= start) return;
      five.seconds += end - start;
      five.closing += Math.max(0, end - Math.max(start, closingFrom));
      const last = five.stints.at(-1);
      if (last && last.end === start) last.end = end;
      else five.stints.push({ start, end });
    };

    // The plays that list this side's five, by period, in game order.
    const byPeriod = new Map<number, Array<{ e: PlayByPlayEvent; index: number }>>();
    flow.order.forEach((e, index) => {
      if (!fiveOf(e)?.length) return;
      const list = byPeriod.get(e.period) ?? [];
      list.push({ e, index });
      byPeriod.set(e.period, list);
    });

    let first: string | null = null;
    for (const [period, plays] of [...byPeriod].sort((a, b) => a[0] - b[0])) {
      const p = startOf.get(period) ?? { start: 0, length: periodLengthSeconds(flow.order, period) };
      const elapsed = (clock: number) => p.start + p.length - clock;
      let before = p.length;
      for (const { e, index } of plays) {
        const five = entry(fiveOf(e)!);
        first ??= lineupKey(five.personIds);
        five.eventIds.push(e.eventId);
        const clock = clockSeconds(e);
        if (clock >= 0) {
          if (before > clock) onFloor(five, elapsed(before), elapsed(clock));
          before = Math.min(before, clock);
        }
        if (hasScore) {
          const after = flow.scores[index];
          const prev = index === 0 ? { home: 0, away: 0 } : flow.scores[index - 1];
          const home = after.home - prev.home;
          const away = after.away - prev.away;
          five.pf += side === 1 ? home : away;
          five.pa += side === 1 ? away : home;
        }
        const inputs = playPossessionInputs(e);
        if (inputs) {
          if (inputs.side === side) five.own = addInputs(five.own, inputs);
          else five.opp = addInputs(five.opp, inputs);
        }
      }
      // The period's end belongs to the last five.
      if (before > 0) onFloor(entry(fiveOf(plays[plays.length - 1].e)!), elapsed(before), elapsed(0));
    }

    const closer = [...byKey.values()].reduce<{ key: string | null; seconds: number }>(
      (best, l) => (l.closing > best.seconds ? { key: lineupKey(l.personIds), seconds: l.closing } : best),
      { key: null, seconds: 0 },
    ).key;

    const lineups: Lineup[] = [...byKey.values()]
      .map((l) => {
        const key = lineupKey(l.personIds);
        return {
          side,
          personIds: l.personIds,
          seconds: l.seconds,
          plusMinus: hasScore ? l.pf - l.pa : null,
          ptsFor: hasScore ? l.pf : null,
          ptsAgainst: hasScore ? l.pa : null,
          possessions: (possessionsOf(l.own) + possessionsOf(l.opp)) / 2,
          stints: l.stints,
          started: key === first,
          closed: key === closer,
          eventIds: l.eventIds,
        };
      })
      .sort((a, b) => b.seconds - a.seconds);
    if (side === 1) out.home = lineups;
    else out.away = lineups;
  }
  return out;
}
