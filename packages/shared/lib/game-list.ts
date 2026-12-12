/**
 * What the game view's list shows: which plays a set of filters keeps, and
 * the rows the list is made of (a header per period, the markers that fall
 * between plays, the plays themselves). Pure.
 */
import type { GameMarks, GameTimeout } from "../types/game-marks";
import type { PlayByPlayEvent } from "../types/match";
import type { GameFlow, GameMoment, PeriodScore, Score, ScoringRun } from "./game-flow";
import { EMPTY_PLAY_FILTERS, matchesPlay, playFiltersCount, type PlayFilters } from "./play-filters";
import type { GameTimeline, TimedPlay } from "./game-timeline";
import { filterKeyOf, type TimedCustomClip } from "./clip-composer";
import type { CustomClip } from "./custom-clip";

export interface GameFilters {
  /** 0 = both teams, 1 = home, 2 = away. */
  team: 0 | 1 | 2;
  /** What every list of plays filters by (play-filters.ts): event types, players (by key), shot types, situations, quarters, the moment, labels. */
  play: PlayFilters;
  /** With a player chosen: every play while that player is on the floor, not only their own. */
  onCourt: boolean;
  /** The plays behind a number in the Stats view, by name ("Lind: three-point attempts"); combines with the rest. */
  picked: PickedPlays | null;
  /**
   * "custom": the coach's own clips only (Kind is Your clips; docs/custom-clips.md). Absent in a view
   * remembered before clips existed, which reads as null.
   */
  kind?: "custom" | null;
}

/** A named set of plays: what a number in the Stats view stands for. */
export interface PickedPlays {
  name: string;
  eventIds: ReadonlySet<number>;
}

export const EMPTY_GAME_FILTERS: GameFilters = {
  team: 0,
  play: EMPTY_PLAY_FILTERS,
  onCourt: false,
  picked: null,
  kind: null,
};

/** How many of the filter popover's fields are narrowing the list (the count on its button). The moment counts too. */
export function gameFilterCount(f: GameFilters): number {
  return playFiltersCount(f.play);
}

/** Whether anything narrows the list: a filtered list offers "Add all", and heads a run only when it is filtered to runs. */
export function gameFiltersActive(f: GameFilters): boolean {
  return f.team !== 0 || f.picked !== null || f.kind === "custom" || gameFilterCount(f) > 0;
}

function teamOf(e: PlayByPlayEvent): number | null {
  return e.eventTeam?.teamNumber ?? e.player?.teamNumber ?? null;
}


export interface GameFilterContext {
  /** gameMoments' answer. */
  moments: ReadonlyMap<number, ReadonlySet<GameMoment>>;
  /** The labels on a play, by clip key. */
  labelsOf?: (key: string) => ReadonlySet<string> | undefined;
  /** The plays while the chosen player is on the floor, by eventId; read only while `onCourt` is on. */
  onCourtIds?: ReadonlySet<number> | null;
}

/**
 * The test a play passes to be listed. Groups combine (team and moment and
 * period…); inside a group any chosen value will do. With `onCourt` on and
 * the on-court plays known, the player filter means "while they are on the
 * floor" instead of "their own plays".
 */
export function keepPlay(filters: GameFilters, ctx: GameFilterContext): (play: TimedPlay) => boolean {
  const whileOnCourt = filters.onCourt && filters.play.players.size > 0 && !!ctx.onCourtIds;
  const play: PlayFilters = whileOnCourt ? { ...filters.play, players: new Set() } : filters.play;
  if (filters.kind === "custom") return () => false;
  return (p) => {
    const e = p.event;
    if (filters.picked && !filters.picked.eventIds.has(e.eventId)) return false;
    if (filters.team !== 0 && teamOf(e) !== filters.team) return false;
    if (whileOnCourt && !ctx.onCourtIds!.has(e.eventId)) return false;
    return matchesPlay(play, e, ctx.labelsOf?.(p.key), ctx.moments.get(e.eventId));
  };
}

/**
 * The test a coach's own clip passes to be listed beside the plays. A clip is
 * no play: it has no event, team or shot, so a filter on any of those (the
 * event chips, shot types, situations, moments, a team, Stats' picks) leaves
 * clips out. The quarters, the labels and the players (who is in the clip)
 * apply to it as to a play; Kind is Your clips lists clips alone.
 */
export function keepCustomClip(filters: GameFilters, ctx: Pick<GameFilterContext, "labelsOf">): (clip: TimedCustomClip) => boolean {
  if (filters.picked !== null || filters.team !== 0) return () => false;
  return (c) => customClipMatches(filters.play, c.clip, ctx.labelsOf?.(c.key), c.period);
}

/**
 * Whether a coach's own clip passes a list's filters (play-filters.ts), as a
 * play does: the quarters, the labels and the players (who is in it) apply;
 * a filter on what only a play has (event chips, shot types, situations, a
 * team, a moment) leaves it out.
 */
export function customClipMatches(
  f: PlayFilters,
  clip: Pick<CustomClip, "players">,
  labels: ReadonlySet<string> | undefined,
  period: number | null,
): boolean {
  if (f.types.size > 0 || f.shotTypes.size > 0 || f.situations.size > 0 || f.teams.size > 0 || f.moment !== null) return false;
  if (f.periods.size > 0 && (period === null || !f.periods.has(period))) return false;
  if (f.players.size > 0 && !clip.players.some((p) => f.players.has(filterKeyOf(p)))) return false;
  if ((f.labels?.size ?? 0) > 0 && (!labels || ![...f.labels!].some((id) => labels.has(id)))) return false;
  return true;
}

export type GameRow =
  /** A period's header: its own score and how many plays (and the coach's own clips) are listed under it. */
  | { kind: "period"; key: string; period: number; score: PeriodScore | null; plays: number; clips: number }
  /** One of the coach's own clips, where it starts among the plays. */
  | { kind: "custom"; key: string; clip: TimedCustomClip }
  /** A timeout, where it fell among the plays. */
  | { kind: "timeout"; key: string; timeout: GameTimeout }
  /** A scoring run, above its first basket. */
  | { kind: "run"; key: string; run: ScoringRun }
  /** The end of a period, with the score then: `half` after the second, `final` after the last. */
  | { kind: "period_end"; key: string; period: number; score: Score | null; half: boolean; final: boolean }
  | { kind: "play"; key: string; play: TimedPlay };

/**
 * The list's rows. Unfiltered, the game reads like a scoresheet: every play,
 * with timeouts, runs and period ends where they happened. Filtered, only
 * the plays that match are listed, and the game's frame stays around them:
 * every period of the game keeps its header, its timeouts where they fell
 * among the plays left, and its end, also a period with no play listed. A
 * coach looking at the made twos still sees every timeout and the final
 * score. Only a period filter takes periods away, and a filter nothing
 * matches lists nothing (the list says so instead). A run is headed only when
 * every one of its baskets is there to stand under it: unfiltered, or
 * filtered to runs.
 */
export function gameRows(input: {
  timeline: Pick<GameTimeline, "plays" | "timeOf">;
  keep: (play: TimedPlay) => boolean;
  filters: GameFilters;
  flow: GameFlow;
  marks?: GameMarks | null;
  /** The coach's own clips (by end), each listed where it ends: after the plays it holds; `keepCustom` says which. */
  customs?: readonly TimedCustomClip[];
  keepCustom?: (clip: TimedCustomClip) => boolean;
}): GameRow[] {
  const { timeline, keep, filters, flow, marks, customs = [], keepCustom = () => true } = input;
  const filtered = gameFiltersActive(filters);
  const rows: GameRow[] = [];

  const byPeriod = new Map<number, TimedPlay[]>();
  /** Every period the game has a play in. */
  const played = new Set<number>();
  for (const play of timeline.plays) {
    played.add(play.event.period);
    if (!keep(play)) continue;
    const list = byPeriod.get(play.event.period) ?? [];
    list.push(play);
    byPeriod.set(play.event.period, list);
  }
  const clipsByPeriod = new Map<number, TimedCustomClip[]>();
  for (const c of customs) {
    if (c.period === null || !keepCustom(c)) continue;
    played.add(c.period);
    const list = clipsByPeriod.get(c.period) ?? [];
    list.push(c);
    clipsByPeriod.set(c.period, list);
  }
  if (byPeriod.size === 0 && clipsByPeriod.size === 0) return rows;
  const periods = [...played].filter((p) => filters.play.periods.size === 0 || filters.play.periods.has(p)).sort((a, b) => a - b);
  const lastPeriod = flow.order.length > 0 ? Math.max(...flow.order.map((e) => e.period)) : 0;

  const showRuns = !filtered || filters.play.moment === "run";
  const runStarts = new Map<number, ScoringRun>();
  if (showRuns) for (const run of flow.runs) runStarts.set(run.fromEventId, run);

  for (const period of periods) {
    const plays = byPeriod.get(period) ?? [];
    const clips = [...(clipsByPeriod.get(period) ?? [])].sort((a, b) => a.end - b.end);
    rows.push({
      kind: "period",
      key: `period:${period}`,
      period,
      score: flow.periods.find((p) => p.period === period) ?? null,
      plays: plays.length,
      clips: clips.length,
    });

    // Every timeout of the period sits before the first listed play after it, filtered or not: under
    // "after timeouts" that is the play it led to.
    const timeouts = (marks?.timeouts ?? [])
      .filter((t) => t.period === period)
      .map((timeout) => ({ timeout, time: timeline.timeOf(timeout.realWorldTime, period) }));
    let nextTimeout = 0;
    let nextClip = 0;
    const isBefore = (t: { timeout: GameTimeout; time: number | null }, play: TimedPlay) =>
      t.time !== null ? t.time <= play.time : t.timeout.eventId < play.event.eventId;
    // A clip and a timeout waiting for the same play go in the order they happened; a timeout with no place first.
    const timeoutFirst = (clip: TimedCustomClip) => {
      const t = timeouts[nextTimeout];
      return t.time === null || t.time <= clip.end;
    };
    const pushTimeout = () => {
      const { timeout } = timeouts[nextTimeout++];
      rows.push({ kind: "timeout", key: `timeout:${timeout.eventId}`, timeout });
    };
    const pushClip = () => {
      const clip = clips[nextClip++];
      rows.push({ kind: "custom", key: clip.key, clip });
    };

    for (const play of plays) {
      for (;;) {
        const timeoutDue = nextTimeout < timeouts.length && isBefore(timeouts[nextTimeout], play);
        // A clip goes after every play up to where it ends: its key play, the assist logged with it.
        const clipDue = nextClip < clips.length && clips[nextClip].end < play.time;
        if (timeoutDue && (!clipDue || timeoutFirst(clips[nextClip]))) pushTimeout();
        else if (clipDue) pushClip();
        else break;
      }
      const run = runStarts.get(play.event.eventId);
      if (run) rows.push({ kind: "run", key: `run:${run.fromEventId}`, run });
      rows.push({ kind: "play", key: play.key, play });
    }
    while (nextTimeout < timeouts.length || nextClip < clips.length) {
      if (nextTimeout < timeouts.length && (nextClip >= clips.length || timeoutFirst(clips[nextClip]))) pushTimeout();
      else pushClip();
    }

    const total = flow.periods.find((p) => p.period === period);
    rows.push({
      kind: "period_end",
      key: `end:${period}`,
      period,
      score: total ? { home: total.homeTotal, away: total.awayTotal } : null,
      half: period === 2 && lastPeriod > 2,
      final: period === lastPeriod,
    });
  }
  return rows;
}
