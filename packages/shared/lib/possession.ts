/**
 * The possession around a play or a second of the video: what a coach's own
 * clip starts as (docs/custom-clips.md). A possession runs from one change of
 * possession to the next, read off the play-by-play: a made field goal (an
 * and-one ends at its free throw), the last free throw of a trip when it goes
 * in, a defensive rebound, a turnover, and the period's start and end. An
 * offensive rebound, a foul that gives a side-out and a missed shot keep the
 * possession going.
 *
 * A feed that records no rebounds and no turnovers (Profixio's district
 * protocol) can't say where a possession changes hands, and neither can a
 * stretch the feed missed plays in: both get a fixed length instead
 * (`kind: "fixed"`). A possession is measured on the game clock: free throws,
 * a foul's stoppage and a timeout make it long in the video, not on the clock. Pure; times are on the game
 * timeline's axis (lib/game-timeline.ts).
 */
import type { PlayByPlayEvent } from "../types/match";
import { clockSeconds } from "./game-flow";

/** Before the change of possession that starts it: the made basket or the rebound, in the picture. */
export const POSSESSION_LEAD_SECONDS = 1;
/** After the play that ends it: the ball through the net, the rebound secured. */
export const POSSESSION_TAIL_SECONDS = 2;
/**
 * Longer than this on the game clock, the feed missed something: two shot
 * clocks, room for an offensive rebound or a kicked ball. (Alvik–Fryshuset,
 * Q1 0:54 → 0:40: a foul, two missed free throws, an offensive rebound and a
 * basket are 14 s on the clock and 86 s in the video.)
 */
export const POSSESSION_MAX_CLOCK_SECONDS = 48;
/** Longer than this in the video, whatever the clock says: free throws and a timeout fit, a quarter break doesn't. */
export const POSSESSION_MAX_VIDEO_SECONDS = 240;
/** For a feed with no game clock: the video's length is all there is to go by. */
export const POSSESSION_MAX_UNCLOCKED_SECONDS = 60;
/** Shorter than this is no possession to watch (two plays stamped together). */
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
  /** "possession": from one change of possession to the next. "fixed": a fixed length, the feed couldn't say. */
  kind: "possession" | "fixed";
  /** The change of possession it starts from; null at a period's start or for a fixed clip. */
  from: PossessionPlay | null;
  /** The play that ends it; null at a period's end or for a fixed clip. */
  to: PossessionPlay | null;
  period: number | null;
}

/** Where a possession is asked for: around a play, or around a second of the video. */
export type PossessionAt = { play: PossessionPlay } | { time: number };

const isShot = (e: PlayByPlayEvent) => e.type === "2pt" || e.type === "3pt";
const sameTeam = (a: PlayByPlayEvent, b: PlayByPlayEvent) => {
  const ta = a.eventTeam?.teamNumber ?? a.player?.teamNumber ?? null;
  const tb = b.eventTeam?.teamNumber ?? b.player?.teamNumber ?? null;
  return ta !== null && ta === tb;
};

/** "2of2", "1of1", "3of3": the trip's last free throw. Null when the feed doesn't say. */
function lastOfTrip(e: PlayByPlayEvent): boolean | null {
  const m = /^(\d)of(\d)$/i.exec(e.subType ?? "");
  return m ? m[1] === m[2] : null;
}

/**
 * Whether the play at `i` (an index into `order`) hands the ball to the other
 * team. Looks ahead for the free throws of an and-one and of a trip whose
 * free throws the feed doesn't number.
 */
function changesPossession(order: readonly PossessionPlay[], i: number): boolean {
  const e = order[i].event;
  const sub = e.subType?.toLowerCase() ?? "";
  if (e.type === "turnover") return true;
  if (e.type === "rebound") return sub.includes("def");
  // Free throws of the same team on the same clock come after it: an and-one, or a trip still under way.
  const throwsFollow = () => {
    for (let j = i + 1; j < order.length; j++) {
      const n = order[j].event;
      if (n.period !== e.period || n.gameClockTime !== e.gameClockTime) return false;
      if (n.type === "freethrow" && sameTeam(n, e)) return true;
    }
    return false;
  };
  if (isShot(e)) return !!e.isSuccessful && !throwsFollow();
  if (e.type === "freethrow") {
    if (!e.isSuccessful) return false;
    const last = lastOfTrip(e);
    return last ?? !throwsFollow();
  }
  return false;
}

/** Whether the feed says where possessions change hands: it records rebounds or turnovers. */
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
 * playhead well past the last play is in the possession after it: past a
 * basket, the inbound that follows, not the possession the basket ended.
 * Without footage, the play on screen.
 */
export function clipAnchor(play: PossessionPlay | null, playhead: number | null): PossessionAt | null {
  if (playhead === null) return play ? { play } : null;
  if (play && play.time + POSSESSION_TAIL_SECONDS >= playhead) return { play };
  return { time: playhead };
}

/**
 * The possession around a play or a second: from the change of possession
 * before it (POSSESSION_LEAD_SECONDS earlier) to the play that ends it
 * (POSSESSION_TAIL_SECONDS later), inside its period. Around a second, a
 * playhead just after a basket (within the tail) means the possession that
 * basket ended.
 */
export function possessionAround(tl: PossessionTimeline, at: PossessionAt): PossessionWindow {
  const t = "play" in at ? at.play.time : at.time;
  const band = "play" in at ? (tl.bands.find((b) => b.period === at.play.event.period) ?? bandAt(tl.bands, t)) : bandAt(tl.bands, t);
  const period = band?.period ?? ("play" in at ? at.play.event.period : null);
  if (!feedSplitsPossessions(tl)) return fixed(at, period);

  // The period's plays in time order.
  const order = tl.byTime.map((i) => tl.plays[i]).filter((p) => period === null || p.event.period === period);
  const ends = order.map((_, i) => changesPossession(order, i));

  // The play the possession ends with: the first change of possession at or after the anchor.
  let endIdx = -1;
  if ("play" in at) {
    const self = order.findIndex((p) => p.key === at.play.key);
    if (self < 0) return fixed(at, period);
    endIdx = ends.findIndex((isEnd, i) => isEnd && i >= self);
    const fromIdx = lastEndBefore(ends, self);
    return windowOf(order, fromIdx, endIdx, band, at, period);
  }
  endIdx = ends.findIndex((isEnd, i) => isEnd && order[i].time + POSSESSION_TAIL_SECONDS >= t);
  const fromIdx = lastEndBefore(ends, endIdx < 0 ? order.length : endIdx);
  return windowOf(order, fromIdx, endIdx, band, at, period);
}

function lastEndBefore(ends: readonly boolean[], before: number): number {
  for (let i = before - 1; i >= 0; i--) if (ends[i]) return i;
  return -1;
}

function windowOf(
  order: readonly PossessionPlay[],
  fromIdx: number,
  endIdx: number,
  band: PossessionBand | null,
  at: PossessionAt,
  period: number | null,
): PossessionWindow {
  const from = fromIdx >= 0 ? order[fromIdx] : null;
  const to = endIdx >= 0 ? order[endIdx] : null;
  // With no change of possession before it, the period's start; with none after it, the period's end.
  const start = from ? from.time - POSSESSION_LEAD_SECONDS : band?.start;
  const end = to ? to.time + POSSESSION_TAIL_SECONDS : band?.end;
  if (start === undefined || end === undefined) return fixed(at, period);
  const length = end - start;
  if (length < POSSESSION_MIN_SECONDS || length > POSSESSION_MAX_VIDEO_SECONDS) return fixed(at, period);
  if (tooLongOnTheClock(from, to, length)) return fixed(at, period);
  return { start: Math.max(0, start), end, kind: "possession", from, to, period };
}

/**
 * Whether the possession ran longer than one does: on the game clock between
 * its two plays when both have one (a period's start or end counts as the
 * play's own clock: the clock starts at the period's length, which isn't
 * known here, so only the far end is measured), else in the video.
 */
function tooLongOnTheClock(from: PossessionPlay | null, to: PossessionPlay | null, videoLength: number): boolean {
  const a = from ? clockSeconds(from.event) : -1;
  const b = to ? clockSeconds(to.event) : -1;
  if (from && to && a >= 0 && b >= 0) return a - b > POSSESSION_MAX_CLOCK_SECONDS;
  if ((from && a < 0) || (to && b < 0) || (!from && !to)) return videoLength > POSSESSION_MAX_UNCLOCKED_SECONDS;
  // One end is the period's edge: its clock isn't on a play. The video's length, with room for stoppages.
  return videoLength > POSSESSION_MAX_VIDEO_SECONDS / 2;
}
