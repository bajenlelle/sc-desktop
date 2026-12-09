/**
 * Per-quarter sync, for game videos that skip the breaks between quarters.
 * Each cut moves every later play, so a quarter can carry its own sync
 * (SyncPoint.periods); a quarter without one follows the nearest earlier
 * quarter that has one (see syncForPeriod in clip-timing.ts). A cut inside a
 * quarter (SyncPoint.cuts, "From this play on") places the plays after it.
 */

import { computeVideoTime } from "./clip-timing";
import { periodLabel } from "./events";
import type { PeriodMark, PeriodSync, PlayByPlayEvent, SyncAnchorKind, SyncCheck, SyncCut, SyncPoint } from "../types/match";

const isTime = (s: unknown): s is string => typeof s === "string" && !Number.isNaN(new Date(s).getTime());
const isSeconds = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/**
 * A stored sync point with its per-period parts checked. Entries that can't
 * place a play (a bad time, or period "1", which is the top-level sync) are
 * dropped rather than trusted. The Q1 fields are left as they are.
 */
export function normalizeSyncPoint(raw: SyncPoint): SyncPoint {
  const out: SyncPoint = { ...raw };

  if ("periods" in raw) {
    const periods: Record<string, PeriodSync> = {};
    for (const [key, ps] of Object.entries(raw.periods ?? {})) {
      const p = Number(key);
      if (Number.isInteger(p) && p >= 2 && ps && isSeconds(ps.syncVideoTime) && isTime(ps.syncRealWorldTime)) {
        periods[String(p)] = ps;
      }
    }
    if (Object.keys(periods).length > 0) out.periods = periods;
    else delete out.periods;
  }

  if ("marks" in raw) {
    const marks: Record<string, PeriodMark> = {};
    for (const [key, m] of Object.entries(raw.marks ?? {})) {
      const p = Number(key);
      if (!Number.isInteger(p) || p < 1 || !m?.anchor || !isTime(m.anchor.realWorldTime)) continue;
      const mark: PeriodMark = { anchor: m.anchor };
      if (isTime(m.startRealWorldTime)) mark.startRealWorldTime = m.startRealWorldTime;
      if (isTime(m.endRealWorldTime)) mark.endRealWorldTime = m.endRealWorldTime;
      marks[String(p)] = mark;
    }
    if (Object.keys(marks).length > 0) out.marks = marks;
    else delete out.marks;
  }

  if ("breaksCut" in raw && typeof raw.breaksCut !== "boolean") delete out.breaksCut;

  if ("basket" in raw && !(raw.basket && Number.isInteger(raw.basket.eventId) && isSeconds(raw.basket.videoTime))) delete out.basket;

  if ("cuts" in raw) {
    const cuts = (Array.isArray(raw.cuts) ? raw.cuts : []).filter(
      (c): c is SyncCut =>
        !!c && Number.isInteger(c.period) && c.period >= 1 && isSeconds(c.syncVideoTime) && isTime(c.syncRealWorldTime),
    );
    if (cuts.length > 0) {
      out.cuts = sortCuts(
        cuts.map((c) => ({
          period: c.period,
          syncRealWorldTime: c.syncRealWorldTime,
          syncVideoTime: c.syncVideoTime,
          ...(Number.isInteger(c.eventId) ? { eventId: c.eventId } : {}),
          ...(c.jump === true ? { jump: true as const } : {}),
        })),
      );
    } else delete out.cuts;
  }

  if ("playTimes" in raw) {
    const playTimes: Record<string, number> = {};
    const stored = raw.playTimes && typeof raw.playTimes === "object" ? raw.playTimes : {};
    for (const [key, seconds] of Object.entries(stored)) {
      if (Number.isInteger(Number(key)) && isSeconds(seconds)) playTimes[key] = seconds;
    }
    if (Object.keys(playTimes).length > 0) out.playTimes = playTimes;
    else delete out.playTimes;
  }

  if ("checks" in raw) {
    const seen = new Set<number>();
    const checks = (Array.isArray(raw.checks) ? raw.checks : [])
      .filter(
        (c): c is SyncCheck =>
          !!c && Number.isInteger(c.period) && c.period >= 1 && Number.isInteger(c.eventId) && isTime(c.realWorldTime) && isSeconds(c.videoTime),
      )
      // One check a play, the first stored.
      .filter((c) => !seen.has(c.eventId) && !!seen.add(c.eventId))
      .map((c) => ({ period: c.period, eventId: c.eventId, realWorldTime: c.realWorldTime, videoTime: c.videoTime }));
    if (checks.length > 0) out.checks = checks.sort((a, b) => timeOf(a.realWorldTime) - timeOf(b.realWorldTime));
    else delete out.checks;
  }

  if ("footageStart" in raw && !(isSeconds(raw.footageStart) && raw.footageStart > 0)) delete out.footageStart;
  return out;
}

/** The parts of a sync a coach edits, in a fixed order, so two syncs can be compared. */
function editedParts(sync: SyncPoint | undefined): unknown {
  if (!sync) return null;
  const n = normalizeSyncPoint(sync);
  const periods = Object.entries(n.periods ?? {})
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([k, ps]) => [k, ps.syncVideoTime, ps.syncRealWorldTime]);
  const cuts = (n.cuts ?? []).map((c) => [c.period, c.syncVideoTime, c.syncRealWorldTime, c.eventId ?? null, c.jump ?? false]);
  const playTimes = Object.entries(n.playTimes ?? {}).sort(([a], [b]) => Number(a) - Number(b));
  const checks = (n.checks ?? []).map((c) => [c.eventId, c.videoTime]);
  return [n.syncVideoTime, n.syncRealWorldTime, n.breaksCut ?? null, periods, cuts, playTimes, checks, n.footageStart ?? null];
}

/**
 * Whether two syncs place every play the same way and carry the same cut
 * answer: the tip-off, each quarter's own sync, the cuts, the plays with a
 * place of their own, the checked plays and `breaksCut`.
 * The league marks don't count. A missing sync equals another missing one.
 */
export function sameSyncPoint(a: SyncPoint | undefined, b: SyncPoint | undefined): boolean {
  return JSON.stringify(editedParts(a)) === JSON.stringify(editedParts(b));
}

const timeOf = (iso: string) => new Date(iso).getTime();
const sortCuts = (cuts: SyncCut[]) => [...cuts].sort((a, b) => timeOf(a.syncRealWorldTime) - timeOf(b.syncRealWorldTime));

/** The sync with `cuts` in place of its own (none = the field goes). */
export function withCuts(sync: SyncPoint, cuts: SyncCut[]): SyncPoint {
  const next: SyncPoint = { ...sync };
  if (cuts.length > 0) next.cuts = sortCuts(cuts);
  else delete next.cuts;
  return next;
}

/**
 * "From this play on": the play `event` is at `videoTime` in the video, and
 * so is every later play, up to the next quarter with its own sync or the
 * next cut. The cut starts `leadSeconds` before the play (the clip's
 * pre-roll), so the play's own clip moves too; a cut already at that moment
 * is replaced.
 */
export function syncFromPlayOn(
  sync: SyncPoint,
  event: { realWorldTime: string; period: number; eventId?: number },
  videoTime: number,
  leadSeconds: number,
): SyncPoint {
  const from = new Date(timeOf(event.realWorldTime) - leadSeconds * 1000).toISOString();
  const cut: SyncCut = {
    period: event.period,
    syncRealWorldTime: from,
    syncVideoTime: videoTime - leadSeconds,
    ...(Number.isInteger(event.eventId) ? { eventId: event.eventId } : {}),
  };
  // A cut at the same moment, or between the new one and the play, would
  // still place the play: this fix replaces it.
  const others = (sync.cuts ?? []).filter((c) => {
    const t = timeOf(c.syncRealWorldTime);
    return Math.abs(t - timeOf(from)) >= 500 && !(t > timeOf(from) && t <= timeOf(event.realWorldTime));
  });
  return withCuts(sync, [...others, cut]);
}

/** The first play at or after a cut, which names it on the game page ("From Q2 5:12"). */
export function firstPlayOfCut<E extends { realWorldTime?: string | null }>(cut: SyncCut, events: E[]): E | null {
  const from = timeOf(cut.syncRealWorldTime);
  let best: E | null = null;
  let bestAt = Infinity;
  for (const e of events) {
    const t = e.realWorldTime ? timeOf(e.realWorldTime) : NaN;
    if (!Number.isNaN(t) && t >= from && t < bestAt) {
      best = e;
      bestAt = t;
    }
  }
  return best;
}

/** Removes the cut that starts at `realWorldTime`. */
export function clearSyncCut(sync: SyncPoint, realWorldTime: string): SyncPoint {
  return withCuts(sync, (sync.cuts ?? []).filter((c) => c.syncRealWorldTime !== realWorldTime));
}

/**
 * The next point after a play that already has its own placement, which a
 * "From this play on" change stops at: a cut later in the game, or a later
 * quarter with its own sync. Null when nothing follows.
 */
export function nextFixAfter(
  sync: SyncPoint,
  event: { realWorldTime: string; period: number },
): { kind: "cut"; realWorldTime: string } | { kind: "period"; period: number } | null {
  const at = timeOf(event.realWorldTime);
  const cut = (sync.cuts ?? []).find((c) => timeOf(c.syncRealWorldTime) > at);
  const periods = Object.keys(sync.periods ?? {})
    .map(Number)
    .filter((p) => Number.isInteger(p) && p > event.period)
    .sort((a, b) => a - b);
  const period = periods[0];
  // A quarter's own sync starts that quarter, so it comes before any cut inside it or later.
  if (period !== undefined && (!cut || cut.period >= period)) return { kind: "period", period };
  return cut ? { kind: "cut", realWorldTime: cut.syncRealWorldTime } : null;
}

/** Periods `from` … up to (not including) the next period with its own sync: what a shift of `from` moves. */
function followingRange(sync: SyncPoint, from: number): (p: number) => boolean {
  const next = Object.keys(sync.periods ?? {})
    .map(Number)
    .filter((p) => Number.isInteger(p) && p > from)
    .sort((a, b) => a - b)[0];
  return (p) => p >= from && (next === undefined || p < next);
}

/** Moves the cuts in the periods that follow `from` by `deltaSeconds`. */
function shiftCuts(sync: SyncPoint, from: number, deltaSeconds: number): SyncPoint {
  if (!sync.cuts?.length) return sync;
  const moves = followingRange(sync, from);
  return withCuts(
    sync,
    sync.cuts.map((c) => (moves(c.period) ? { ...c, syncVideoTime: c.syncVideoTime + deltaSeconds } : c)),
  );
}

/** The fields of a play the period math reads. */
export type PeriodEvent = Pick<
  PlayByPlayEvent,
  "period" | "realWorldTime" | "type" | "isSuccessful" | "eventTeam" | "scoreHome" | "scoreAway"
>;

export interface PeriodAnchor {
  realWorldTime: string;
  kind: SyncAnchorKind;
  label: string;
}

const msOf = (iso: string | undefined | null) => (iso ? new Date(iso).getTime() : Number.NaN);
const MADE_BASKET = new Set(["2pt", "3pt", "freethrow"]);

/** The game's periods in order: every period with a play or a mark. */
export function gamePeriods(events: PeriodEvent[], marks?: SyncPoint["marks"]): number[] {
  const set = new Set<number>();
  for (const e of events) if (Number.isInteger(e.period) && e.period >= 1) set.add(e.period);
  for (const key of Object.keys(marks ?? {})) {
    const p = Number(key);
    if (Number.isInteger(p) && p >= 1) set.add(p);
  }
  return [...set].sort((a, b) => a - b);
}

function playsByPeriod(events: PeriodEvent[]): Map<number, PeriodEvent[]> {
  const by = new Map<number, PeriodEvent[]>();
  for (const e of events) {
    if (!Number.isFinite(msOf(e.realWorldTime))) continue;
    const list = by.get(e.period) ?? [];
    list.push(e);
    by.set(e.period, list);
  }
  for (const list of by.values()) list.sort((a, b) => msOf(a.realWorldTime) - msOf(b.realWorldTime));
  return by;
}

/**
 * Each period's first made basket as its anchor, from the stored plays: the
 * marks for a game imported before the league's period times were kept.
 * Plays only, so no start or end times.
 */
export function periodMarksFromEvents(events: PeriodEvent[]): Record<string, PeriodMark> {
  const marks: Record<string, PeriodMark> = {};
  for (const [period, plays] of playsByPeriod(events)) {
    const basket = plays.find((e) => e.isSuccessful === 1 && MADE_BASKET.has(e.type));
    const name = periodLabel(period);
    if (basket) {
      const team = basket.eventTeam?.teamName?.trim();
      const score =
        basket.scoreHome != null && basket.scoreAway != null ? ` (${basket.scoreHome}\u2013${basket.scoreAway})` : "";
      marks[String(period)] = {
        anchor: {
          realWorldTime: basket.realWorldTime,
          kind: "first_basket",
          label: team ? `${team}'s first basket of ${name}${score}` : `The first basket of ${name}${score}`,
        },
      };
    } else {
      marks[String(period)] = {
        anchor: { realWorldTime: plays[0].realWorldTime, kind: "play", label: `The first play of ${name}` },
      };
    }
  }
  return marks;
}

/** The game's marks: the league's from the import, else the plays'. */
function marksFor(sync: SyncPoint, events: PeriodEvent[]): Record<string, PeriodMark> {
  const fromPlays = periodMarksFromEvents(events);
  return { ...fromPlays, ...(sync.marks ?? {}) };
}

/** When a period started and ended on the wall clock (ms): the league's marks, else its first and last plays. */
function periodBounds(
  period: number,
  marks: Record<string, PeriodMark>,
  plays: Map<number, PeriodEvent[]>,
): { start: number; end: number } {
  const list = plays.get(period) ?? [];
  const mark = marks[String(period)];
  const start = Number.isFinite(msOf(mark?.startRealWorldTime)) ? msOf(mark?.startRealWorldTime) : msOf(list[0]?.realWorldTime);
  const end = Number.isFinite(msOf(mark?.endRealWorldTime))
    ? msOf(mark?.endRealWorldTime)
    : msOf(list[list.length - 1]?.realWorldTime);
  return { start, end };
}

/**
 * Each period's wall-clock span in ms, in order: the league's times, else
 * the period's first and last plays. A period with neither is left out.
 */
export function periodSpans(sync: SyncPoint, events: PeriodEvent[]): Array<{ period: number; start: number; end: number }> {
  const marks = marksFor(sync, events);
  const plays = playsByPeriod(events);
  const out: Array<{ period: number; start: number; end: number }> = [];
  for (const period of gamePeriods(events, marks)) {
    const { start, end } = periodBounds(period, marks, plays);
    if (Number.isFinite(start) && Number.isFinite(end)) out.push({ period, start, end });
  }
  return out;
}

/** Seconds of wall clock between each period and the one before it (keyed by the later period). */
export function breakSeconds(sync: SyncPoint, events: PeriodEvent[]): Record<string, number> {
  const marks = marksFor(sync, events);
  const plays = playsByPeriod(events);
  const out: Record<string, number> = {};
  const periods = gamePeriods(events, marks);
  for (const p of periods) {
    if (p < 2) continue;
    const gap = (periodBounds(p, marks, plays).start - periodBounds(p - 1, marks, plays).end) / 1000;
    if (Number.isFinite(gap)) out[String(p)] = Math.max(0, gap);
  }
  return out;
}

/** The Q1 sync on its own, as a game without per-period syncs reads it. */
function q1Only(sync: SyncPoint): SyncPoint {
  return { syncVideoTime: sync.syncVideoTime, syncRealWorldTime: sync.syncRealWorldTime };
}

/**
 * Whether the video looks like it skips the breaks: placed with the Q1 sync
 * alone, the play-by-play runs past the end of the video by more than
 * `toleranceSeconds`, and the game had breaks to cut (over a minute in all).
 * `overrunSeconds` is how far past the end the last play lands.
 */
export function videoLooksCut({
  durationSeconds,
  events,
  sync,
  toleranceSeconds = 45,
}: {
  durationSeconds: number | null;
  events: PeriodEvent[];
  sync: SyncPoint;
  toleranceSeconds?: number;
}): { cut: boolean; overrunSeconds: number; breakSeconds: number } {
  const breaks = Object.values(breakSeconds(sync, events)).reduce((a, b) => a + b, 0);
  if (durationSeconds == null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return { cut: false, overrunSeconds: 0, breakSeconds: breaks };
  }
  const q1 = q1Only(sync);
  let last = Number.NEGATIVE_INFINITY;
  for (const e of events) {
    const t = computeVideoTime({ realWorldTime: e.realWorldTime }, q1);
    if (t !== null && t > last) last = t;
  }
  const overrun = Number.isFinite(last) ? Math.max(0, last - durationSeconds) : 0;
  return { cut: overrun > toleranceSeconds && breaks > 60, overrunSeconds: overrun, breakSeconds: breaks };
}

/**
 * The sync each period would have if the video skipped every break: a
 * period without its own sync is placed straight after the previous one
 * ends, less `allowanceSeconds` of break the cut usually leaves in. Earlier
 * predictions chain into later ones. Periods with their own sync are kept.
 */
export function projectedSync(sync: SyncPoint, events: PeriodEvent[], allowanceSeconds = 5): SyncPoint {
  const marks = marksFor(sync, events);
  const plays = playsByPeriod(events);
  const periods: Record<string, PeriodSync> = { ...(sync.periods ?? {}) };
  const projected: SyncPoint = { ...sync, periods };
  for (const p of gamePeriods(events, marks)) {
    if (p < 2 || periods[String(p)]) continue;
    const prevEnd = periodBounds(p - 1, marks, plays).end;
    const { start } = periodBounds(p, marks, plays);
    if (!Number.isFinite(prevEnd) || !Number.isFinite(start)) continue;
    const gap = Math.max(0, (start - prevEnd) / 1000 - allowanceSeconds);
    const anchor = marks[String(p)]?.anchor;
    const anchorTime = anchor?.realWorldTime ?? new Date(start).toISOString();
    const before = computeVideoTime({ realWorldTime: anchorTime, period: p - 1 }, projected);
    if (before === null) continue;
    periods[String(p)] = {
      syncVideoTime: before - gap,
      syncRealWorldTime: anchorTime,
      ...(anchor ? { anchor: { kind: anchor.kind, label: anchor.label } } : {}),
    };
  }
  return projected;
}

/**
 * Where a period's anchor should be in a video that skips the breaks,
 * predicted from the periods before it (never from the period's own sync,
 * so the suggestion stays available after the coach sets one).
 */
export function predictPeriodAnchor(sync: SyncPoint, events: PeriodEvent[], period: number): number | null {
  if (period < 2) return null;
  const { [String(period)]: _own, ...others } = sync.periods ?? {};
  const later = Object.keys(others).filter((k) => Number(k) > period);
  for (const k of later) delete others[k];
  const projected = projectedSync({ ...sync, periods: others }, events);
  const anchor = marksFor(sync, events)[String(period)]?.anchor;
  const own = projected.periods?.[String(period)];
  if (!own) return null;
  return anchor ? computeVideoTime({ realWorldTime: anchor.realWorldTime, period }, projected) : own.syncVideoTime;
}

export interface PeriodRow {
  period: number;
  /** "Q2", "OT1". */
  name: string;
  /** What to look for in the video. */
  anchor: PeriodAnchor | null;
  /** The period has its own sync; otherwise it follows `follows`. */
  set: boolean;
  follows: number;
  /** Where the anchor is in the video with the current syncs. */
  videoTime: number | null;
  /** Where it should be if the video skips the breaks. */
  suggested: number | null;
}

/** The rows of a quarter-by-quarter sync, Q2 onward. */
export function describePeriodSyncs(sync: SyncPoint, events: PeriodEvent[]): PeriodRow[] {
  const marks = marksFor(sync, events);
  const rows: PeriodRow[] = [];
  for (const p of gamePeriods(events, marks)) {
    if (p < 2) continue;
    const anchor = marks[String(p)]?.anchor ?? null;
    const own = sync.periods?.[String(p)];
    let follows = 1;
    for (const k of Object.keys(sync.periods ?? {})) {
      const q = Number(k);
      if (q < p && q > follows) follows = q;
    }
    rows.push({
      period: p,
      name: periodLabel(p),
      anchor,
      set: !!own,
      follows,
      videoTime: anchor ? computeVideoTime({ realWorldTime: anchor.realWorldTime, period: p }, sync) : null,
      suggested: predictPeriodAnchor(sync, events, p),
    });
  }
  return rows;
}

/** A period's own sync, placed on its anchor at `videoTime` in the video. Period 1 is the game's sync point. */
export function setPeriodSync(sync: SyncPoint, period: number, videoTime: number, anchor: PeriodAnchor): SyncPoint {
  if (period <= 1) {
    // The tip-off set itself is no longer worked out from a basket.
    const { basket: _basket, ...rest } = sync;
    return { ...rest, syncVideoTime: videoTime };
  }
  return {
    ...sync,
    periods: {
      ...(sync.periods ?? {}),
      [String(period)]: {
        syncVideoTime: videoTime,
        syncRealWorldTime: anchor.realWorldTime,
        anchor: { kind: anchor.kind, label: anchor.label },
      },
    },
  };
}

/** Drops a period's own sync: it follows the nearest earlier period again. */
export function clearPeriodSync(sync: SyncPoint, period: number): SyncPoint {
  if (!sync.periods?.[String(period)]) return sync;
  const { [String(period)]: _gone, ...rest } = sync.periods;
  const next: SyncPoint = { ...sync, periods: rest };
  if (Object.keys(rest).length === 0) delete next.periods;
  return next;
}

/** Drops every per-period sync: the whole game follows Q1 again. */
export function clearAllPeriodSyncs(sync: SyncPoint): SyncPoint {
  const { periods: _gone, ...rest } = sync;
  return rest;
}

/**
 * Moves a period (and every later period that follows it) by `deltaSeconds`,
 * with the cuts inside those periods. A period without its own sync gets
 * one, on its mark's anchor when there is one, so the game page can show
 * where that quarter is set.
 */
export function shiftPeriod(sync: SyncPoint, events: PeriodEvent[], period: number, deltaSeconds: number): SyncPoint {
  return shiftCuts(movePeriodSync(sync, events, period, deltaSeconds), Math.max(1, period), deltaSeconds);
}

function movePeriodSync(sync: SyncPoint, events: PeriodEvent[], period: number, deltaSeconds: number): SyncPoint {
  if (period <= 1) return { ...sync, syncVideoTime: sync.syncVideoTime + deltaSeconds, ...movedBasket(sync, deltaSeconds) };
  const own = sync.periods?.[String(period)];
  if (own) {
    return {
      ...sync,
      periods: { ...sync.periods, [String(period)]: { ...own, syncVideoTime: own.syncVideoTime + deltaSeconds } },
    };
  }
  const anchor = marksFor(sync, events)[String(period)]?.anchor;
  if (anchor) {
    // Where the quarter starts now, without a cut inside the quarter itself
    // (that cut places only the plays after it, and moves with them below).
    const own = (sync.cuts ?? []).filter((c) => c.period !== period);
    const at = computeVideoTime({ realWorldTime: anchor.realWorldTime, period }, withCuts(sync, own));
    if (at !== null) return setPeriodSync(sync, period, at + deltaSeconds, anchor);
  }
  let base: { syncVideoTime: number; syncRealWorldTime: string } = sync;
  let baseP = 1;
  for (const [k, ps] of Object.entries(sync.periods ?? {})) {
    const q = Number(k);
    if (q < period && q > baseP) {
      base = ps;
      baseP = q;
    }
  }
  // A cut in the quarters before this one, after that base, is what places it now.
  const lastCut = (sync.cuts ?? []).filter((c) => c.period >= baseP && c.period < period).at(-1);
  if (lastCut) base = lastCut;
  return {
    ...sync,
    periods: {
      ...(sync.periods ?? {}),
      [String(period)]: { syncVideoTime: base.syncVideoTime + deltaSeconds, syncRealWorldTime: base.syncRealWorldTime },
    },
  };
}

/**
 * Moves the stretch a play is in by `deltaSeconds`, from where the stretch
 * starts: the latest cut at or before the play in its quarter, else the
 * quarter's own start (which gets its own sync when it had none). Later
 * quarters that follow the stretch move with it; a cut later in the quarter
 * and a later quarter with its own sync stay.
 */
export function shiftStretch(
  sync: SyncPoint,
  events: PeriodEvent[],
  event: { realWorldTime: string; period: number },
  deltaSeconds: number,
): SyncPoint {
  const at = timeOf(event.realWorldTime);
  const cut = (sync.cuts ?? []).filter((c) => c.period === event.period && timeOf(c.syncRealWorldTime) <= at).at(-1);
  if (!cut) return movePeriodSync(sync, events, event.period, deltaSeconds);
  return withCuts(
    sync,
    sync.cuts!.map((c) => (c === cut ? { ...c, syncVideoTime: c.syncVideoTime + deltaSeconds } : c)),
  );
}

/**
 * A re-import's new sync, keeping what the coach already fixed on the same
 * video: each quarter's own sync (one set again during the re-import wins,
 * and none when the coach now says the video holds the whole game), the
 * cuts, the plays with a place of their own, the checked plays, and the cut
 * answer. Another video starts over.
 */
export function carrySyncOver(previous: SyncPoint | undefined, next: SyncPoint, sameVideo: boolean): SyncPoint {
  if (!previous || !sameVideo) return next;
  const out: SyncPoint = { ...next };
  // "The video holds the whole game" drops the quarters on purpose.
  const periods = next.breaksCut === false ? {} : { ...(previous.periods ?? {}), ...(next.periods ?? {}) };
  if (Object.keys(periods).length > 0) out.periods = periods;
  if (!next.cuts && previous.cuts?.length) out.cuts = previous.cuts;
  if (next.breaksCut === undefined && previous.breaksCut !== undefined) out.breaksCut = previous.breaksCut;
  // A play found in this video is still there.
  if (!next.playTimes && previous.playTimes) out.playTimes = previous.playTimes;
  // A check whose play the re-import moved no longer counts (lib/sync-check.ts reads only the ones that still hold).
  if (!next.checks && previous.checks?.length) out.checks = previous.checks;
  // Where the game's footage begins is the video's, whatever the sync.
  if (next.footageStart === undefined && previous.footageStart !== undefined) out.footageStart = previous.footageStart;
  return out;
}

/**
 * The game's sync with the tip-off (Q1) at `videoTime`; every quarter that
 * has its own sync, the league marks and the cut answer stay as they are.
 * `tipoffRealWorldTime` is the tip-off on the wall clock for a game whose
 * sync has none yet (no sync at all, or one saved without it): without it no
 * play can be placed. A tip-off set here is no longer a basket's (`basket`).
 */
export function withTipoff(sync: SyncPoint | undefined, videoTime: number, tipoffRealWorldTime?: string | null): SyncPoint {
  const { basket: _basket, ...rest } = sync ?? ({} as Partial<SyncPoint>);
  return { ...rest, syncVideoTime: videoTime, syncRealWorldTime: sync?.syncRealWorldTime || tipoffRealWorldTime || "" };
}

/** The game's sync placed by a basket the coach set: the tip-off it gives, and the basket kept to show and adjust. */
export function withBasket(
  sync: SyncPoint | undefined,
  tipoffVideoTime: number,
  basket: NonNullable<SyncPoint["basket"]>,
  tipoffRealWorldTime?: string | null,
): SyncPoint {
  return { ...withTipoff(sync, tipoffVideoTime, tipoffRealWorldTime), basket };
}

/** The basket the game was synced on, moved with the tip-off it gives. */
function movedBasket(sync: SyncPoint, deltaSeconds: number): Pick<SyncPoint, "basket"> {
  return sync.basket ? { basket: { ...sync.basket, videoTime: sync.basket.videoTime + deltaSeconds } } : {};
}

/** Moves every period of the game by `deltaSeconds`. */
export function shiftWholeGame(sync: SyncPoint, deltaSeconds: number): SyncPoint {
  const next: SyncPoint = { ...sync, syncVideoTime: sync.syncVideoTime + deltaSeconds, ...movedBasket(sync, deltaSeconds) };
  if (sync.periods) {
    next.periods = Object.fromEntries(
      Object.entries(sync.periods).map(([k, ps]) => [k, { ...ps, syncVideoTime: ps.syncVideoTime + deltaSeconds }]),
    );
  }
  if (sync.cuts) next.cuts = sync.cuts.map((c) => ({ ...c, syncVideoTime: c.syncVideoTime + deltaSeconds }));
  return next;
}

