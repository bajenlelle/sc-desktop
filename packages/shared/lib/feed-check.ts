/**
 * Does a league feed look whole? When the scorer's table loses its stats
 * program (it hangs, the laptop dies), the Genius feed stops part-way, misses
 * stretches of the game, or ends on a score that isn't the official one. The
 * app can't mend that, but it can say so, on the game and wherever it is
 * listed, so a coach doesn't hunt for plays that were never recorded.
 *
 * Run on the raw actions (period rows included; normalizeGeniusActions drops
 * them) against the fixture, whose `scoreString` is the official result once
 * its `matchStatus` is COMPLETE. The
 * genius function runs it on every `match` read and re-fetches a feed that
 * fails it while the game is recent, since the table often finishes or mends
 * the feed afterwards. Pure: no fetches here.
 */
// Type-only imports: the genius edge function (Deno) imports this file, and
// Deno can't resolve the extensionless runtime imports the apps use.
import type { PlayByPlayEvent } from "../types/match";
import type { GeniusAction, GeniusFixture } from "./genius";

/** As events.ts's periodLabel: "Q1".."Q4", then "OT1", "OT2". */
const periodLabel = (period: number) => (period > 4 ? `OT${period - 4}` : `Q${period}`);
/** As genius.ts's globalPeriod: OT periods restart at 1, so OT1 = 5. */
function globalPeriod(period: number, periodType: string): number {
  if (!periodType.toUpperCase().includes("OVERTIME")) return period;
  return period > 4 ? period : 4 + period;
}

export type FeedIssue =
  /** The feed stops before the game's end: the last period has no end row, or regulation ends tied. */
  | { kind: "ends_early" }
  /** The feed's last running score is not the official final score. */
  | { kind: "score_mismatch" }
  /** A regulation period has no plays at all. */
  | { kind: "missing_period"; period: number }
  /** A stretch of a period's game clock ("MM:SS", from → to, counting down) with no plays. */
  | { kind: "clock_gap"; period: number; from: string; to: string }
  /** A coach's copy only (copyStatsCheck): the league's feed now has plays the copy lacks. */
  | { kind: "outdated"; missing: number };

export interface FeedCheck {
  ok: boolean;
  issues: FeedIssue[];
  /** Where the feed's game time ends: its last period (global, OT1 = 5) and the lowest clock in it. */
  lastPlay?: { period: number; clock: string };
  /** [home, away] as the feed has it at its end. */
  feedScore?: [number, number];
  /** [home, away] as the league's fixture has it; absent until the fixture has a result. */
  officialScore?: [number, number];
}

/**
 * Game clock with no plays at all, in seconds, before a stretch counts as a
 * gap. A senior game has a row every ~10 s of game clock; minutes without one
 * only happen when the stats program was down.
 */
export const GAP_SECONDS = 180;
/** Rows that say nothing about whether the table was recording play. */
const NOT_PLAY = new Set(["substitution", "game", "clock"]);
/** Bookkeeping rows: present even in a period whose plays are missing. */
const ADMIN = new Set(["period", "game", "clock", "substitution", "timeout"]);
/** More gaps than this in one feed are listed as the first ones only. */
const MAX_GAPS = 5;

function seconds(clock: string): number {
  const m = /^(\d+):(\d+)/.exec(clock ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : Number.NaN;
}

function score(raw: unknown): number | null {
  if (raw === "" || raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.round(s % 60)).padStart(2, "0")}`;

export function checkGeniusFeed(actions: readonly GeniusAction[], fixture: GeniusFixture): FeedCheck {
  const home = fixture.competitors.find((c) => c.isHomeCompetitor === 1) ?? fixture.competitors[0];
  const away = fixture.competitors.find((c) => c !== home);
  // The fixture's score is the official result only once the league marks the game complete: until then the
  // fixture list (refreshed every 6 h) reads "0"–"0" or a live score.
  const final = fixture.matchStatus === "COMPLETE";
  const officialHome = final ? score(home?.scoreString) : null;
  const officialAway = final ? score(away?.scoreString) : null;
  const officialScore: [number, number] | undefined =
    officialHome != null && officialAway != null ? [officialHome, officialAway] : undefined;

  const byPeriod = new Map<number, GeniusAction[]>();
  for (const a of actions) {
    const p = globalPeriod(a.period, a.periodType ?? "");
    if (!Number.isInteger(p) || p < 1) continue;
    let list = byPeriod.get(p);
    if (!list) byPeriod.set(p, (list = []));
    list.push(a);
  }
  if (byPeriod.size === 0) return { ok: true, issues: [], officialScore };

  const last = Math.max(...byPeriod.keys());
  const lastRows = [...byPeriod.get(last)!].sort((a, b) => a.actionNumber - b.actionNumber);
  const end = lastRows.filter((a) => a.actionType === "period" && a.subType === "end").at(-1);

  // The feed's score at its end: the last period's end row, else that period's latest row with a score.
  const scored = end && score(end.score1) != null ? end : [...lastRows].reverse().find((a) => score(a.score1) != null && score(a.score2) != null);
  const feedScore: [number, number] | undefined = scored ? [score(scored.score1)!, score(scored.score2)!] : undefined;

  // The lowest clock in the last period, plays and period rows alike (late entries carry earlier clocks).
  const lowest = lastRows.reduce<number>((min, a) => {
    const s = seconds(a.clock);
    return Number.isFinite(s) && s < min ? s : min;
  }, Number.POSITIVE_INFINITY);
  const lastPlay = Number.isFinite(lowest) ? { period: last, clock: mmss(lowest) } : undefined;

  const issues: FeedIssue[] = [];
  const tied = feedScore != null && feedScore[0] === feedScore[1];
  if (last < 4 || !end || tied) issues.push({ kind: "ends_early" });
  if (officialScore && feedScore && (officialScore[0] !== feedScore[0] || officialScore[1] !== feedScore[1])) {
    issues.push({ kind: "score_mismatch" });
  }

  const missing = new Set<number>();
  for (let p = 1; p <= Math.min(4, last); p++) {
    const rows = byPeriod.get(p) ?? [];
    if (!rows.some((a) => !ADMIN.has(a.actionType))) missing.add(p);
  }
  for (const p of missing) issues.push({ kind: "missing_period", period: p });

  let gaps = 0;
  for (const [p, rows] of [...byPeriod.entries()].sort((a, b) => a[0] - b[0])) {
    if (missing.has(p)) continue;
    // Game time covered, by clock (rows arrive out of clock order when the table enters plays late).
    const clocks = [
      ...new Set(rows.filter((a) => !NOT_PLAY.has(a.actionType)).map((a) => seconds(a.clock)).filter(Number.isFinite)),
    ].sort((a, b) => b - a);
    for (let i = 1; i < clocks.length && gaps < MAX_GAPS; i++) {
      if (clocks[i - 1] - clocks[i] < GAP_SECONDS) continue;
      issues.push({ kind: "clock_gap", period: p, from: mmss(clocks[i - 1]), to: mmss(clocks[i]) });
      gaps++;
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    ...(lastPlay ? { lastPlay } : {}),
    ...(feedScore ? { feedScore } : {}),
    ...(officialScore ? { officialScore } : {}),
  };
}

/** "02:20" → "2:20", as clocks are read aloud. */
const spoken = (clock: string) => clock.replace(/^(\d+:\d+).*$/, "$1").replace(/^0(\d:)/, "$1");
const pair = (s: [number, number]) => `${s[0]}–${s[1]}`;

/**
 * One or two sentences on what is wrong, for a tooltip or a banner: the worst
 * issue first (where the stats stop, then a period with nothing, then a gap,
 * then the score). Empty for a feed that passed.
 */
export function feedCheckSummary(check: FeedCheck | null | undefined): string {
  if (!check || check.ok) return "";
  const kinds = new Set(check.issues.map((i) => i.kind));
  if (kinds.has("outdated")) return "The league has updated the stats since this game was imported.";
  const official = check.officialScore ? ` The final score is ${pair(check.officialScore)}.` : "";
  if (kinds.has("ends_early") && check.lastPlay) {
    const at = `${periodLabel(check.lastPlay.period)} ${spoken(check.lastPlay.clock)}`;
    const feed = check.feedScore ? ` (${pair(check.feedScore)})` : "";
    const mismatch = kinds.has("score_mismatch") ? official : "";
    return `League stats stop at ${at}${feed}.${mismatch}`;
  }
  const missing = check.issues.find((i) => i.kind === "missing_period");
  if (missing && missing.kind === "missing_period") return `League stats have no plays in ${periodLabel(missing.period)}.`;
  const gap = check.issues.find((i) => i.kind === "clock_gap");
  if (gap && gap.kind === "clock_gap") {
    return `League stats have no plays in ${periodLabel(gap.period)} from ${spoken(gap.from)} to ${spoken(gap.to)}.`;
  }
  if (kinds.has("score_mismatch") && check.feedScore && check.officialScore) {
    return `League stats end at ${pair(check.feedScore)}, but the final score is ${pair(check.officialScore)}.`;
  }
  return "League stats look incomplete.";
}

/** A stored check, read defensively (it comes from a jsonb column any app version may write). */
export function readFeedCheck(raw: unknown): FeedCheck | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<FeedCheck>;
  if (typeof r.ok !== "boolean" || !Array.isArray(r.issues)) return null;
  return r as FeedCheck;
}

/**
 * What a coach's copy of a game should say about its stats: the league's check
 * (`live`, from the genius function), plus `outdated` first when the feed now
 * has plays the copy doesn't (it was imported before the table finished or
 * mended the feed). Null when the function sent no check (an older function):
 * nothing is known, so nothing is stored.
 */
export function copyStatsCheck(
  live: FeedCheck | null | undefined,
  liveEvents: readonly Pick<PlayByPlayEvent, "eventId">[],
  copyEvents: readonly Pick<PlayByPlayEvent, "eventId">[],
): FeedCheck | null {
  if (!live) return null;
  const have = new Set(copyEvents.map((e) => e.eventId));
  const missing = liveEvents.filter((e) => e.eventId != null && !have.has(e.eventId)).length;
  if (missing === 0) return live;
  return { ...live, ok: false, issues: [{ kind: "outdated", missing }, ...live.issues] };
}

/** Two checks that say the same (a copy's stored one against a fresh one): no save needed. */
export function sameFeedCheck(a: FeedCheck | null | undefined, b: FeedCheck | null | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
