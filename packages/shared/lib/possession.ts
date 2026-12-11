/**
 * The stretch of play around a play or a second of the video: what a coach's
 * own clip starts as (docs/custom-clips.md). A coach saves what a team did
 * with the ball until the whistle, not a possession as the box score counts
 * it, so a stretch runs while the ball is live and stops where the action
 * stops:
 *
 * - It ends at a made field goal (an and-one too: at the basket, not at its
 *   free throw), a foul (with free throws or not: a side-out to the same team
 *   starts a new stretch, and a coach who wants both keeps both), a turnover,
 *   a defensive rebound, or the period's end.
 * - It starts where play starts again: at that basket, foul, turnover or
 *   rebound, and after free throws at the trip's last free throw. Free throws
 *   are in no stretch: a missed last free throw and its rebound start the
 *   next one.
 * - An offensive rebound off a missed shot keeps it going. So does a ball out
 *   of bounds that the same team keeps: the feed doesn't record it, so the
 *   coach splits that one.
 *
 * A feed that records no rebounds and no turnovers (Profixio's district
 * protocol) can't say where play changes hands, and neither can a stretch the
 * feed missed plays in: both get a fixed length instead (`kind: "fixed"`).
 * Length is measured on the game clock: a stoppage makes a stretch long in the
 * video, not on the clock. Pure; times are on the game timeline's axis
 * (lib/game-timeline.ts).
 */
import type { PlayByPlayEvent } from "../types/match";
import { isBookkeepingEvent } from "./events";
import { clockSeconds } from "./game-flow";

/** Before the play that starts it: the made basket, the rebound or the free throw, in the picture. */
export const POSSESSION_LEAD_SECONDS = 1;
/** After the play that ends it: the ball through the net, the rebound secured, the whistle. */
export const POSSESSION_TAIL_SECONDS = 2;
/** Longer than this on the game clock, the feed missed something: two shot clocks, room for an offensive rebound or a kicked ball. */
export const POSSESSION_MAX_CLOCK_SECONDS = 48;
/** Longer than this in the video, whatever the clock says: a timeout fits, a quarter break doesn't. */
export const POSSESSION_MAX_VIDEO_SECONDS = 240;
/** For a feed with no game clock: the video's length is all there is to go by. */
export const POSSESSION_MAX_UNCLOCKED_SECONDS = 60;
/** Shorter than this is nothing to watch (two plays stamped together). */
export const POSSESSION_MIN_SECONDS = 3;
/** A fixed clip: this long, ending at the playhead, or around a play as its clip is (its play 3 s from the end). */
export const FIXED_CLIP_SECONDS = 20;
export const FIXED_CLIP_TAIL_SECONDS = 3;

/** A play on the axis: the game timeline's TimedPlay is one. */
export interface PossessionPlay {
  key: string;
  event: PlayByPlayEvent;
  time: number;
}

export interface PossessionBand {
  period: number;
  start: number;
  end: number;
}

/** What it reads: the game timeline (lib/game-timeline.ts) is one. */
export interface PossessionTimeline {
  plays: readonly PossessionPlay[];
  /** Indices into `plays` by time, then eventId. */
  byTime: readonly number[];
  bands: readonly PossessionBand[];
}

export interface PossessionWindow {
  start: number;
  end: number;
  /** "possession": a stretch of play read off the feed. "fixed": a fixed length, the feed couldn't say. */
  kind: "possession" | "fixed";
  /** The play it starts from (a basket, a rebound, a turnover, a last free throw); null at a period's start or for a fixed clip. */
  from: PossessionPlay | null;
  /** The play that ends it; null at a period's end or for a fixed clip. */
  to: PossessionPlay | null;
  period: number | null;
}

/** Where a stretch is asked for: around a play, or around a second of the video. */
export type PossessionAt = { play: PossessionPlay } | { time: number };

/** Where the action stops (`end`) and where play starts again (`restart`): the same play, or the last free throw after it. */
interface Stop {
  end: number;
  restart: number;
}

const teamOf = (e: PlayByPlayEvent) => e.eventTeam?.teamNumber ?? e.player?.teamNumber ?? null;
const isShot = (e: PlayByPlayEvent) => e.type === "2pt" || e.type === "3pt";

/**
 * The last free throw of a trip by `team` that follows `i` on the same clock
 * (fouls, a foul drawn and the feed's bookkeeping may stand between); -1 when
 * no free throw follows.
 */
function tripAfter(order: readonly PossessionPlay[], i: number, team: number | null): number {
  const e = order[i].event;
  let last = -1;
  for (let j = i + 1; j < order.length; j++) {
    const n = order[j].event;
    if (n.period !== e.period || n.gameClockTime !== e.gameClockTime) break;
    if (n.type === "freethrow" && (team === null || teamOf(n) === team)) last = j;
  }
  return last;
}

/** Two plays of one moment: on the same clock and within a second of each other. */
function sameMoment(a: PossessionPlay, b: PossessionPlay): boolean {
  return a.event.gameClockTime === b.event.gameClockTime && Math.abs(a.time - b.time) <= 1;
}

/** Where the action stops in a period's plays, in order. */
function stopsOf(order: readonly PossessionPlay[]): Stop[] {
  const stops: Stop[] = [];
  for (let i = 0; i < order.length; i++) {
    const e = order[i].event;
    if (isBookkeepingEvent(e)) continue;
    const sub = e.subType?.toLowerCase() ?? "";
    const team = teamOf(e);
    let stop: Stop | null = null;
    if (isShot(e) && e.isSuccessful) {
      // An and-one: the basket ends it, play starts again after its free throw.
      const trip = tripAfter(order, i, team);
      stop = { end: i, restart: trip >= 0 ? trip : i };
    } else if (e.type === "foul") {
      // The whistle: play starts again after the other team's free throws, or at once from the side.
      const other = team === 1 ? 2 : team === 2 ? 1 : null;
      const trip = tripAfter(order, i, other);
      stop = { end: i, restart: trip >= 0 ? trip : i };
    } else if (e.type === "turnover" || (e.type === "rebound" && sub.includes("def"))) {
      stop = { end: i, restart: i };
    }
    if (!stop) continue;
    // One whistle the feed writes as two plays (an offensive foul and its turnover): one stop.
    const prev = stops.at(-1);
    if (prev && sameMoment(order[prev.restart], order[stop.end])) {
      prev.restart = Math.max(prev.restart, stop.restart);
    } else {
      stops.push(stop);
    }
    // The free throws are in no stretch, and the rebound of a missed last one starts the next stretch: it is no stop.
    if (stop.restart > stop.end) {
      i = stop.restart;
      const next = order[i + 1]?.event;
      if (next && next.type === "rebound" && !isBookkeepingEvent(next)) i += 1;
    }
  }
  return stops;
}

/** Whether the feed says where play changes hands: it records rebounds or turnovers. */
export function feedSplitsPossessions(tl: Pick<PossessionTimeline, "plays">): boolean {
  return tl.plays.some((p) => p.event.type === "rebound" || p.event.type === "turnover");
}

function bandAt(bands: readonly PossessionBand[], t: number): PossessionBand | null {
  let best: PossessionBand | null = null;
  let gap = Infinity;
  for (const b of bands) {
    if (t >= b.start && t <= b.end) return b;
    const d = t < b.start ? b.start - t : t - b.end;
    if (d < gap) {
      gap = d;
      best = b;
    }
  }
  return best;
}

function fixed(at: PossessionAt, period: number | null): PossessionWindow {
  const end = "play" in at ? at.play.time + FIXED_CLIP_TAIL_SECONDS : at.time;
  return { start: Math.max(0, end - FIXED_CLIP_SECONDS), end, kind: "fixed", from: null, to: null, period };
}

/**
 * What a press of Clip means where the coach is: the play on screen while the
 * playhead hasn't passed it by more than the tail (a row just clicked starts
 * its pre-roll before it; a basket just scored), else the playhead itself. A
 * playhead well past the last play is in the stretch after it: past a basket,
 * the inbound that follows, not the stretch the basket ended. Without
 * footage, the play on screen.
 */
export function clipAnchor(play: PossessionPlay | null, playhead: number | null): PossessionAt | null {
  if (playhead === null) return play ? { play } : null;
  if (play && play.time + POSSESSION_TAIL_SECONDS >= playhead) return { play };
  return { time: playhead };
}

/**
 * The stretch of play around a play or a second, inside its period: from
 * where play last started again (POSSESSION_LEAD_SECONDS before it) to where
 * the action stops (POSSESSION_TAIL_SECONDS after it). A free throw, or a
 * second during a trip to the line, means the stretch that led to the foul.
 */
export function possessionAround(tl: PossessionTimeline, at: PossessionAt): PossessionWindow {
  const t = "play" in at ? at.play.time : at.time;
  const band = "play" in at ? (tl.bands.find((b) => b.period === at.play.event.period) ?? bandAt(tl.bands, t)) : bandAt(tl.bands, t);
  const period = band?.period ?? ("play" in at ? at.play.event.period : null);
  if (!feedSplitsPossessions(tl)) return fixed(at, period);

  const order = tl.byTime.map((i) => tl.plays[i]).filter((p) => period === null || p.event.period === period);
  const stops = stopsOf(order);

  // The stop the stretch ends at: the first whose restart isn't before the anchor (a play up to its free throws).
  let k: number;
  if ("play" in at) {
    const self = order.findIndex((p) => p.key === at.play.key);
    if (self < 0) return fixed(at, period);
    k = stops.findIndex((s) => s.restart >= self);
  } else {
    k = stops.findIndex((s) => t <= Math.max(order[s.end].time + POSSESSION_TAIL_SECONDS, order[s.restart].time));
  }
  const from = k === 0 || (k < 0 && stops.length === 0) ? null : order[stops[(k < 0 ? stops.length : k) - 1].restart];
  const to = k >= 0 ? order[stops[k].end] : null;

  // With no stop before it, the period's start; with none after it, the period's end.
  const start = from ? from.time - POSSESSION_LEAD_SECONDS : band?.start;
  const end = to ? to.time + POSSESSION_TAIL_SECONDS : band?.end;
  if (start === undefined || end === undefined) return fixed(at, period);
  const length = end - start;
  if (length < POSSESSION_MIN_SECONDS || length > POSSESSION_MAX_VIDEO_SECONDS) return fixed(at, period);
  if (tooLong(from, to, length)) return fixed(at, period);
  return { start: Math.max(0, start), end, kind: "possession", from, to, period };
}

/**
 * Whether the stretch ran longer than one does: on the game clock between its
 * two plays when both have one, else in the video (a period's edge has no
 * play, so its clock isn't known here).
 */
function tooLong(from: PossessionPlay | null, to: PossessionPlay | null, videoLength: number): boolean {
  const a = from ? clockSeconds(from.event) : -1;
  const b = to ? clockSeconds(to.event) : -1;
  if (from && to && a >= 0 && b >= 0) return a - b > POSSESSION_MAX_CLOCK_SECONDS;
  if ((from && a < 0) || (to && b < 0) || (!from && !to)) return videoLength > POSSESSION_MAX_UNCLOCKED_SECONDS;
  return videoLength > POSSESSION_MAX_VIDEO_SECONDS / 2;
}
