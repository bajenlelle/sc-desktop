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
 * - Where the feed keeps the game clock's stops and starts (a genius game's
 *   marks, GameMarks.whistles), every whistle ends it, to the second, and play
 *   starts again when the clock does: a foul, a violation, a ball out of
 *   bounds the same team keeps, a timeout. The plays above add what doesn't
 *   stop the clock: a basket (outside the last two minutes), a steal, a
 *   defensive rebound. After free throws the next stretch starts at the last
 *   free throw, made or missed, and runs through the inbound (a missed one
 *   whose rebound goes straight out too), unless a substitution or a timeout
 *   holds the inbound up: then it starts at the inbound. A clock that runs for less than
 *   LIVE_MIN_SECONDS between two other whistles is one stop.
 * - Without them, a timeout ends it, and play starts again when the clock does after it
 *   (the game's marks, lib/game-marks.ts): the play out of a timeout is a
 *   stretch of its own. A timeout right after a whistle is that whistle's.
 * - An offensive rebound off a missed shot keeps it going. So does a ball out
 *   of bounds that the same team keeps: the feed doesn't record it, so the
 *   coach splits that one (unless a timeout was called at it).
 *
 * A feed that records no rebounds and no turnovers (Profixio's district
 * protocol) can't say where play changes hands, and neither can a stretch the
 * feed missed plays in: both get a fixed length instead (`kind: "fixed"`).
 * Length is measured on the game clock: a stoppage makes a stretch long in the
 * video, not on the clock. Pure; times are on the game timeline's axis
 * (lib/game-timeline.ts).
 */
import type { GameTimeout, GameWhistle } from "../types/game-marks";
import type { PlayByPlayEvent } from "../types/match";
import { isBookkeepingEvent } from "./events";
import { clockSeconds } from "./game-flow";

/** Before the play that starts it: the made basket, the rebound or the free throw, in the picture. */
export const POSSESSION_LEAD_SECONDS = 1;
/**
 * Before the clock starts again: it starts when the inbound is touched on the
 * court, and the inbound itself (the official handing over the ball, the pass)
 * comes a few seconds earlier. Never before the whistle.
 */
export const CLOCK_START_LEAD_SECONDS = 3;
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
/** A clock that runs for less than this between two whistles ran for nothing to watch. */
export const LIVE_MIN_SECONDS = 2;
/** A last free throw this close before the clock starts is the inbound's: the stretch starts at it. Longer, something came between. */
const FREE_THROW_INBOUND_SECONDS = 8;
/** A stop after a missed last free throw's rebound went out, up to this long, is the inbound: the stretch runs through it. */
const PASS_OVER_MAX_SECONDS = 30;
/** A play this close to a whistle is that whistle's: logged a moment before it, or just after play went on (a rebound off a missed last free throw). */
const WHISTLE_SLACK_SECONDS = 2;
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

/** A timeout on the axis: when it was called, when the clock started again (null when the feed doesn't say), and its clock. */
export interface PossessionTimeout {
  period: number;
  at: number;
  resume: number | null;
  /** "MM:SS" when it was called. */
  clock: string;
}

/** What it reads: the game timeline (lib/game-timeline.ts) is one, with the game's timeouts placed on it. */
export interface PossessionTimeline {
  plays: readonly PossessionPlay[];
  /** Indices into `plays` by time, then eventId. */
  byTime: readonly number[];
  bands: readonly PossessionBand[];
  timeouts?: readonly PossessionTimeout[];
  whistles?: readonly PossessionWhistle[];
}

/** A whistle on the axis: the clock stopped, and started again (null at a period's end or when the feed doesn't say). */
export interface PossessionWhistle {
  period: number;
  stop: number;
  start: number | null;
  /** "MM:SS" while it stood still. */
  clock: string;
}

/** The game's whistles (GameMarks.whistles) on the timeline's axis, in order; one that can't be placed is left out. */
export function placeWhistles(
  whistles: Readonly<Record<string, readonly GameWhistle[]>> | undefined,
  timeOf: (realWorldTime: string | undefined | null, period: number) => number | null,
): PossessionWhistle[] {
  const out: PossessionWhistle[] = [];
  for (const [key, list] of Object.entries(whistles ?? {})) {
    const period = Number(key);
    for (const [stopIso, startIso, clock] of list) {
      const stop = timeOf(stopIso, period);
      if (stop === null) continue;
      const start = startIso ? timeOf(startIso, period) : null;
      out.push({ period, stop, start: start !== null && start >= stop ? start : null, clock });
    }
  }
  return out.sort((a, b) => a.stop - b.stop);
}

/** The game's timeouts (GameMarks.timeouts) on the timeline's axis; one that can't be placed is left out. */
export function placeTimeouts(
  timeouts: readonly GameTimeout[] | undefined,
  timeOf: (realWorldTime: string | undefined | null, period: number) => number | null,
): PossessionTimeout[] {
  const out: PossessionTimeout[] = [];
  for (const t of timeouts ?? []) {
    const at = timeOf(t.realWorldTime, t.period);
    if (at === null) continue;
    const resume = t.resumeRealWorldTime ? timeOf(t.resumeRealWorldTime, t.period) : null;
    out.push({ period: t.period, at, resume: resume !== null && resume >= at ? resume : null, clock: t.clock });
  }
  return out.sort((a, b) => a.at - b.at);
}

export interface PossessionWindow {
  start: number;
  end: number;
  /** "possession": a stretch of play read off the feed. "fixed": a fixed length, the feed couldn't say. */
  kind: "possession" | "fixed";
  /** The play it starts from (a basket, a rebound, a turnover, a last free throw); null after a timeout, at a period's start or for a fixed clip. */
  from: PossessionPlay | null;
  /** The play that ends it; null at a timeout, at a period's end or for a fixed clip. */
  to: PossessionPlay | null;
  /** What it starts at and ends at; null for a fixed clip. */
  fromKind: "play" | "timeout" | "whistle" | "period" | null;
  toKind: "play" | "timeout" | "whistle" | "period" | null;
  period: number | null;
}

/** Where a stretch is asked for: around a play, or around a second of the video. */
export type PossessionAt = { play: PossessionPlay } | { time: number };

/** Where the action stops (`end`) and where play starts again (`restart`): the same play, or the last free throw after it. */
interface Stop {
  end: number;
  restart: number;
}

/**
 * A stop placed in time: a play's, or a timeout's. `pos` is a place among the
 * period's plays in order (a play's index; between two plays, x.5).
 */
interface Placed {
  endAt: number;
  endPos: number;
  endPlay: PossessionPlay | null;
  endKind: "play" | "timeout" | "whistle";
  restartAt: number;
  restartPos: number;
  restartPlay: PossessionPlay | null;
  restartKind: "play" | "timeout" | "whistle";
  /** The game clock at the restart, in seconds left; −1 unknown. */
  restartClock: number;
  /** The game clock at the end. */
  endClock: number;
}

/**
 * Whether the ball stays dead after a stop until someone restarts it: a
 * whistle (a foul, its free throws, a timeout) or a made basket. A turnover or
 * a defensive rebound is live: a timeout after one, with no play between,
 * stopped something the feed didn't record.
 */
function deadAfter(s: Placed): boolean {
  if (s.restartKind === "timeout") return true;
  const e = s.endPlay?.event;
  const r = s.restartPlay?.event;
  return !!e && (e.type === "foul" || e.type === "2pt" || e.type === "3pt" || r?.type === "freethrow");
}

/**
 * The period's stops from its whistles, with what doesn't stop the clock (a
 * basket, a turnover, a defensive rebound) added from the plays. A play close
 * to a whistle is that whistle's: before it, it ends the stretch there (a
 * basket the clock stopped after); just after play went on, play goes on from
 * it (the rebound of a missed last free throw).
 */
function placeWithWhistles(order: readonly PossessionPlay[], whistles: readonly PossessionWhistle[]): Placed[] {
  const posOf = (t: number) => order.filter((p) => p.time <= t).length - 0.5;
  // The clock's dead stretches. After free throws the next stretch starts at the last free throw, made or missed,
  // as one starts at a made basket: it runs through the inbound. A whistle right after a missed last free throw (the
  // rebound goes out: Alvik–Fryshuset Q1 0:44, the ball out a second later) is passed over while its stop is short;
  // after a long one (a timeout) the play out of it starts on its own. Any other whistle right after play went on
  // ran for nothing to watch: it joins the stop before it.
  const dead: { stop: number; start: number; clock: string; restart: number; freeThrow: PossessionPlay | null }[] = [];
  for (const w of whistles) {
    const prev = dead.at(-1);
    const start = w.start ?? w.stop;
    if (prev && w.stop - prev.start < LIVE_MIN_SECONDS) {
      if (prev.freeThrow && start - w.stop <= PASS_OVER_MAX_SECONDS) continue;
      prev.start = start;
      prev.restart = start;
      prev.freeThrow = null;
      continue;
    }
    // The trip's last free throw in this stop (the clock starts on it when it is missed: a moment of slack). The
    // stretch starts there when the inbound follows it; after a substitution or a timeout first (Alvik–Fryshuset
    // Q1 1:32: the last free throw at 24:47, a substitution, the clock at 25:01) it starts at the inbound.
    const last = order.filter((p) => p.event.type === "freethrow" && p.time >= w.stop && p.time <= start + WHISTLE_SLACK_SECONDS).at(-1) ?? null;
    const freeThrow = last && start - last.time <= FREE_THROW_INBOUND_SECONDS ? last : null;
    dead.push({ stop: w.stop, start, clock: w.clock, restart: freeThrow ? Math.min(freeThrow.time, start) : start, freeThrow });
  }
  const placed: Placed[] = dead.map((d) => {
    const clock = clockSeconds({ gameClockTime: d.clock });
    // What the whistle was for, as the feed logged it (often a few seconds late): the first play in its dead stretch.
    const what = order.find((p) => !isBookkeepingEvent(p.event) && p.time >= d.stop - WHISTLE_SLACK_SECONDS && p.time <= d.start) ?? null;
    return {
      endAt: d.stop,
      endPos: posOf(d.stop - WHISTLE_SLACK_SECONDS),
      endPlay: what,
      endKind: "whistle",
      restartAt: d.restart,
      restartPos: d.freeThrow ? order.indexOf(d.freeThrow) : posOf(d.start),
      restartPlay: d.freeThrow,
      restartKind: d.freeThrow ? "play" : "whistle",
      restartClock: clock,
      endClock: clock,
    };
  });
  const fromWhistle = new Set(placed);
  for (let i = 0; i < order.length; i++) {
    const p = order[i];
    const e = p.event;
    if (isBookkeepingEvent(e)) continue;
    const sub = e.subType?.toLowerCase() ?? "";
    const live = (isShot(e) && e.isSuccessful) || e.type === "turnover" || (e.type === "rebound" && sub.includes("def"));
    if (!live) continue;
    const near = placed.find((w) => fromWhistle.has(w) && p.time >= w.endAt - WHISTLE_SLACK_SECONDS && p.time <= w.restartAt + WHISTLE_SLACK_SECONDS);
    if (near) {
      if (p.time > near.restartAt) {
        Object.assign(near, { restartAt: p.time, restartPos: i, restartPlay: p, restartKind: "play", restartClock: clockSeconds(e) });
      } else if (p.time <= near.endAt) {
        Object.assign(near, { endAt: p.time, endPos: Math.min(near.endPos, i), endPlay: p, endKind: "play", endClock: clockSeconds(e) });
      }
      continue;
    }
    placed.push({ endAt: p.time, endPos: i, endPlay: p, endKind: "play", restartAt: p.time, restartPos: i, restartPlay: p, restartKind: "play", restartClock: clockSeconds(e), endClock: clockSeconds(e) });
  }
  return placed.sort((a, b) => a.endAt - b.endAt || a.endPos - b.endPos);
}

/** The plays' stops with the period's timeouts folded in. */
function placeStops(order: readonly PossessionPlay[], timeouts: readonly PossessionTimeout[]): Placed[] {
  const placed: Placed[] = stopsOf(order).map((s) => ({
    endAt: order[s.end].time,
    endPos: s.end,
    endPlay: order[s.end],
    endKind: "play",
    restartAt: order[s.restart].time,
    restartPos: s.restart,
    restartPlay: order[s.restart],
    restartKind: "play",
    restartClock: clockSeconds(order[s.restart].event),
    endClock: clockSeconds(order[s.end].event),
  }));
  const posOf = (t: number) => order.filter((p) => p.time <= t).length - 0.5;
  for (const t of timeouts) {
    const callPos = posOf(t.at);
    const resume = t.resume ?? t.at;
    const clock = clockSeconds({ gameClockTime: t.clock });
    // Called during a trip to the line: play starts again at the last free throw all the same.
    if (placed.some((s) => s.endPos < callPos && callPos < s.restartPos)) continue;
    const before = placed.filter((s) => s.restartPos < callPos).at(-1);
    if (before && Math.floor(callPos) === before.restartPos && deadAfter(before)) {
      // Right after a whistle, with no play between: that whistle's timeout. Play starts again out of it.
      Object.assign(before, { restartAt: Math.max(before.restartAt, resume), restartPos: Math.max(callPos, posOf(resume)), restartPlay: null, restartKind: "timeout", restartClock: clock });
      continue;
    }
    // A stop the feed didn't record (a ball out of bounds): the timeout ends the stretch.
    placed.push({ endAt: t.at, endPos: callPos, endPlay: null, endKind: "timeout", restartAt: resume, restartPos: Math.max(callPos, posOf(resume)), restartPlay: null, restartKind: "timeout", restartClock: clock, endClock: clock });
    placed.sort((a, b) => a.endPos - b.endPos);
  }
  return placed;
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
  return { start: Math.max(0, end - FIXED_CLIP_SECONDS), end, kind: "fixed", from: null, to: null, fromKind: null, toKind: null, period };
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
 * where play last started again (POSSESSION_LEAD_SECONDS before a play,
 * CLOCK_START_LEAD_SECONDS before the clock starting again) to where
 * the action stops (POSSESSION_TAIL_SECONDS after it). A free throw, or a
 * second during a trip to the line, means the stretch that led to the foul.
 */
export function possessionAround(tl: PossessionTimeline, at: PossessionAt): PossessionWindow {
  const t = "play" in at ? at.play.time : at.time;
  const band = "play" in at ? (tl.bands.find((b) => b.period === at.play.event.period) ?? bandAt(tl.bands, t)) : bandAt(tl.bands, t);
  const period = band?.period ?? ("play" in at ? at.play.event.period : null);
  if (!feedSplitsPossessions(tl)) return fixed(at, period);

  const order = tl.byTime.map((i) => tl.plays[i]).filter((p) => period === null || p.event.period === period);
  const whistles = (tl.whistles ?? []).filter((w) => period === null || w.period === period);
  const stops =
    whistles.length > 0 ? placeWithWhistles(order, whistles) : placeStops(order, (tl.timeouts ?? []).filter((x) => period === null || x.period === period));

  // The stop the stretch ends at: the first whose restart isn't before the anchor (a play up to its free throws).
  let k: number;
  if ("play" in at) {
    const self = order.findIndex((p) => p.key === at.play.key);
    if (self < 0) return fixed(at, period);
    k = stops.findIndex((s) => s.restartPos >= self);
    // A rebound logged while the clock stood (off a missed last free throw that went out) is the next stretch's.
    const inside = k >= 0 && stops[k].endPos < self && self < stops[k].restartPos;
    if (inside && at.play.event.type === "rebound") k = k + 1 < stops.length ? k + 1 : -1;
  } else {
    k = stops.findIndex((s) => t <= Math.max(s.endAt + POSSESSION_TAIL_SECONDS, s.restartAt));
  }
  const fromStop = k === 0 || stops.length === 0 ? null : stops[(k < 0 ? stops.length : k) - 1];
  const toStop = k >= 0 ? stops[k] : null;

  // With no stop before it, the period's start; with none after it, the period's end.
  const clockStart = fromStop !== null && (fromStop.restartKind === "whistle" || fromStop.restartKind === "timeout");
  const start = fromStop
    ? clockStart
      ? Math.max(fromStop.endAt, fromStop.restartAt - CLOCK_START_LEAD_SECONDS)
      : fromStop.restartAt - POSSESSION_LEAD_SECONDS
    : band?.start;
  const end = toStop ? toStop.endAt + POSSESSION_TAIL_SECONDS : band?.end;
  if (start === undefined || end === undefined) return fixed(at, period);
  const length = end - start;
  if (length < POSSESSION_MIN_SECONDS || length > POSSESSION_MAX_VIDEO_SECONDS) return fixed(at, period);
  const clocked = order.length > 0 && order.every((p) => clockSeconds(p.event) >= 0);
  if (tooLong(fromStop?.restartClock ?? null, toStop?.endClock ?? null, length, clocked)) return fixed(at, period);
  return {
    start: Math.max(0, start),
    end,
    kind: "possession",
    from: fromStop?.restartPlay ?? null,
    to: toStop?.endPlay ?? null,
    fromKind: fromStop ? fromStop.restartKind : "period",
    toKind: toStop ? toStop.endKind : "period",
    period,
  };
}

/**
 * Whether the stretch ran longer than one does: on the game clock between its
 * two ends when both are known, else in the video (a period's edge has no
 * clock here; a feed without a clock has none anywhere).
 */
function tooLong(fromClock: number | null, toClock: number | null, videoLength: number, clocked: boolean): boolean {
  if (fromClock !== null && toClock !== null && fromClock >= 0 && toClock >= 0) return fromClock - toClock > POSSESSION_MAX_CLOCK_SECONDS;
  if (!clocked) return videoLength > POSSESSION_MAX_UNCLOCKED_SECONDS;
  return videoLength > POSSESSION_MAX_VIDEO_SECONDS / 2;
}
