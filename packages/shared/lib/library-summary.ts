/**
 * What the desktop's Games page says about a game before it is opened
 * (docs/game-view.md, "The Games page"): its final score (finalScore,
 * matches.final_score, the same for every coach), and what may be wrong with
 * its video against its stats (jumps, quarters that overlap, plays past the
 * end of the video). Those are worked out from every play, the video's length
 * and its cuts, which the list never loads, so they are kept with the game in
 * `matches.library_summary`, written where they change (the desktop's
 * lib/library-summary-keep.ts, the cloud-games job).
 *
 * A summary is for one video and one sync (`key`): one the sync has moved on
 * from since (Details, another computer, an older desktop) is not current,
 * and the Games page checks the game again.
 *
 * Also here: the Games page's filters, its month groups and a game's result
 * from the space's team's side. Pure, no imports beyond shared logic.
 */
import type { GameMarks } from "../types/game-marks";
import type { FinalScore, LibrarySummary, PlayByPlayEvent, StoredMatch, SyncPoint } from "../types/match";

export type { FinalScore, LibrarySummary };
import { isCloudVideo, sameTeam } from "./cloud-games";
import { feedCheckSummary } from "./feed-check";
import { buildGameTimeline } from "./game-timeline";
import { normalizeSyncPoint } from "./period-sync";
import { syncParts, syncProgress } from "./sync-check";
import { videoJumps } from "./video-jumps";

/** Order-independent JSON: Postgres stores jsonb keys in its own order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** FNV-1a, 32 bits: a short fingerprint, not a secret. */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** The video and sync a summary is for. */
export function summaryKey(videoUrl: string | null | undefined, sync: SyncPoint | null | undefined): string {
  return fnv1a(`${videoUrl ?? ""}\n${sync ? canonical(normalizeSyncPoint(sync)) : ""}`);
}

/** The cuts a summary was worked out with: a summary whose recording's cuts have changed since is checked again. */
export function cutsKey(cuts: readonly number[] | null | undefined): string | null {
  return cuts ? fnv1a(cuts.map((c) => c.toFixed(2)).join(",")) : null;
}

/** The final score by the plays: each side's highest running score. */
export function finalScore(events: readonly Pick<PlayByPlayEvent, "scoreHome" | "scoreAway">[]): FinalScore | null {
  let home = -1;
  let away = -1;
  for (const e of events) {
    if (typeof e.scoreHome === "number") home = Math.max(home, e.scoreHome);
    if (typeof e.scoreAway === "number") away = Math.max(away, e.scoreAway);
  }
  return home < 0 || away < 0 ? null : { home, away };
}

/**
 * A game's summary, the way the game view sees it: the same timeline
 * (lib/game-timeline.ts), jumps (lib/video-jumps.ts) and checks
 * (lib/sync-check.ts) its banners are read from. `cuts` null = not known yet.
 */
export function librarySummary(input: {
  matchId: string;
  events: readonly PlayByPlayEvent[];
  videoUrl: string | null | undefined;
  sync: SyncPoint | null | undefined;
  marks?: GameMarks | null;
  durationS: number | null;
  cuts: readonly number[] | null;
  now?: Date;
}): LibrarySummary {
  const sync = input.sync ?? null;
  const durationS = input.durationS != null && input.durationS > 0 ? input.durationS : null;
  const timeline = buildGameTimeline({
    matchId: input.matchId,
    events: input.events,
    sync,
    marks: input.marks,
    durationSeconds: durationS,
  });
  const plays = timeline.plays.map((p) => p.event);
  const synced = timeline.axis === "video" && sync !== null;
  const checksLeft = synced ? syncProgress(syncParts(sync, plays)).left : 0;
  return {
    v: 1,
    key: summaryKey(input.videoUrl, sync),
    checkedAt: (input.now ?? new Date()).toISOString(),
    durationS,
    cutsKey: cutsKey(input.cuts),
    issues: {
      pastEnd: synced ? timeline.pastEnd : 0,
      overlaps: synced && timeline.overlaps && checksLeft > 0,
      jumps: !synced ? 0 : input.cuts === null ? null : videoJumps(input.cuts, sync, plays).filter((j) => !j.answered).length,
    },
  };
}

/** A summary read back from the table, or null when it is anything else. */
export function parseLibrarySummary(raw: unknown): LibrarySummary | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Partial<LibrarySummary>;
  if (s.v !== 1 || typeof s.key !== "string" || typeof s.checkedAt !== "string" || !s.issues || typeof s.issues !== "object") return null;
  const i = s.issues;
  return {
    v: 1,
    key: s.key,
    checkedAt: s.checkedAt,
    durationS: typeof s.durationS === "number" ? s.durationS : null,
    ...(typeof s.cutsKey === "string" || s.cutsKey === null ? { cutsKey: s.cutsKey } : {}),
    issues: {
      pastEnd: typeof i.pastEnd === "number" ? i.pastEnd : 0,
      overlaps: i.overlaps === true,
      jumps: typeof i.jumps === "number" ? i.jumps : null,
    },
  };
}

/** A final score read back from the table, or null when it is anything else. */
export function parseFinalScore(raw: unknown): FinalScore | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  return typeof r.home === "number" && typeof r.away === "number" ? { home: r.home, away: r.away } : null;
}

/** The summary still describes the game's video and sync. */
export function isCurrentSummary(summary: LibrarySummary | null | undefined, match: Pick<StoredMatch, "videoUrl" | "syncPoint">): summary is LibrarySummary {
  return !!summary && summary.key === summaryKey(match.videoUrl, match.syncPoint);
}

/**
 * The Games page's fallback check should work this game out: it has never been checked, or the summary is for
 * another video or sync (a desktop without this code changed it). A summary whose cuts weren't known waits for
 * them to turn up (the cut search keeps it then), never for a timer.
 */
export function needsCheck(match: Pick<StoredMatch, "videoUrl" | "syncPoint" | "isDemo" | "librarySummary">): boolean {
  if (match.isDemo) return false;
  return !isCurrentSummary(match.librarySummary, match);
}

// ---- What the row says --------------------------------------------------------

export type VideoState = "ok" | "missing" | "unreadable";

export interface GameIssue {
  kind: "missing" | "unreadable" | "stats_incomplete" | "jumps" | "overlap" | "past_end" | "not_synced" | "no_video";
  /** error: the video can't play. warning: plays may be in the wrong place. note: a step left, nothing wrong. */
  severity: "error" | "warning" | "note";
  label: string;
  detail: string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const RANK: Record<GameIssue["severity"], number> = { error: 0, warning: 1, note: 2 };

/**
 * Everything the row knows is wrong or left to do, worst first. Empty when the game is fine (or not checked yet).
 * The league's stats (matches.stats_check) are told whatever the video: a game with half its plays missing wants
 * saying before the coach goes looking for them.
 */
export function gameIssues(
  match: Pick<StoredMatch, "videoUrl" | "syncPoint" | "librarySummary" | "isDemo" | "statsCheck">,
  videoState: VideoState | undefined,
): GameIssue[] {
  const out: GameIssue[] = [];
  const stats = match.statsCheck;
  if (stats && !stats.ok && !match.isDemo) {
    const outdated = stats.issues.some((i) => i.kind === "outdated");
    out.push({ kind: "stats_incomplete", severity: "warning", label: outdated ? "Stats updated" : "Stats incomplete", detail: feedCheckSummary(stats) });
  }
  // Stable: the stats warning goes after a video that can't play, before the video's own warnings and the notes.
  return [...out, ...videoIssues(match, videoState)].sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}

function videoIssues(
  match: Pick<StoredMatch, "videoUrl" | "syncPoint" | "librarySummary" | "isDemo">,
  videoState: VideoState | undefined,
): GameIssue[] {
  const out: GameIssue[] = [];
  if (!match.videoUrl) {
    out.push({ kind: "no_video", severity: "note", label: "No video", detail: "Add the game's video to watch its plays." });
    return out;
  }
  if (videoState === "missing") {
    out.push({ kind: "missing", severity: "error", label: "Video not found", detail: "The video file may have been moved or renamed, or it's on another computer." });
  } else if (videoState === "unreadable") {
    out.push({ kind: "unreadable", severity: "error", label: "No access to video", detail: "Pick the video again to let Scoutable read it." });
  }
  if (!match.syncPoint) {
    out.push({ kind: "not_synced", severity: "note", label: "Not synced", detail: "Set the tip-off to place the plays in the video." });
    return out;
  }
  const s = match.librarySummary;
  if (match.isDemo || !isCurrentSummary(s, match)) return out;
  if (s.issues.jumps) {
    out.push({
      kind: "jumps",
      severity: "warning",
      label: "Video jumps",
      detail: `The video jumps ${s.issues.jumps === 1 ? "once" : `${s.issues.jumps} times`} during play, so later plays may be off.`,
    });
  }
  if (s.issues.overlaps) {
    out.push({ kind: "overlap", severity: "warning", label: "Quarters overlap", detail: "Two quarters overlap in the video, so some plays are in the wrong place." });
  }
  if (s.issues.pastEnd > 0) {
    out.push({
      kind: "past_end",
      severity: "warning",
      label: "Video ends early",
      detail: `${plural(s.issues.pastEnd, "play falls", "plays fall")} past the end of the video.`,
    });
  }
  return out;
}

/** A game that wants the coach's attention: it can't play or plays may be in the wrong place. */
export function needsAttention(issues: readonly GameIssue[]): boolean {
  return issues.some((i) => i.severity !== "note");
}

// ---- The space's team and the result ------------------------------------------

/** Which side the space's team played, by name; null when it didn't play (or the space has no team). */
export function teamSide(match: Pick<StoredMatch, "homeTeam" | "awayTeam">, teamName: string | null | undefined): "home" | "away" | null {
  if (!teamName) return null;
  if (sameTeam(match.homeTeam.name, teamName)) return "home";
  if (sameTeam(match.awayTeam.name, teamName)) return "away";
  return null;
}

/** "W 78–65" from the team's side, "78–65" (home first) for others' games; null without a score. */
export function resultFor(
  score: FinalScore | null | undefined,
  side: "home" | "away" | null,
): { text: string; outcome: "W" | "L" | null } | null {
  if (!score) return null;
  if (!side) return { text: `${score.home}–${score.away}`, outcome: null };
  const own = side === "home" ? score.home : score.away;
  const other = side === "home" ? score.away : score.home;
  const outcome = own > other ? "W" : own < other ? "L" : null;
  return { text: `${own}–${other}`, outcome };
}

// ---- Filters and groups --------------------------------------------------------

export type LibraryScope = "all" | "team" | "opponents";
export type VideoKind = "cloud" | "local";

export interface LibraryFilter {
  scope: LibraryScope;
  leagues: string[];
  seasons: string[];
  video: VideoKind[];
  attention: boolean;
}

export const EMPTY_FILTER: LibraryFilter = { scope: "all", leagues: [], seasons: [], video: [], attention: false };

/** Whether any filter narrows the list (the scope counts). */
export function filterIsOn(f: LibraryFilter): boolean {
  return f.scope !== "all" || f.leagues.length > 0 || f.seasons.length > 0 || f.video.length > 0 || f.attention;
}

/** A filter as it was stored, with anything unknown dropped. */
export function parseLibraryFilter(raw: unknown): LibraryFilter {
  if (!raw || typeof raw !== "object") return EMPTY_FILTER;
  const r = raw as Record<string, unknown>;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    scope: r.scope === "team" || r.scope === "opponents" ? r.scope : "all",
    leagues: strings(r.leagues),
    seasons: strings(r.seasons),
    video: strings(r.video).filter((v): v is VideoKind => v === "cloud" || v === "local"),
    attention: r.attention === true,
  };
}

export function videoKind(match: Pick<StoredMatch, "videoUrl">): VideoKind | null {
  if (!match.videoUrl) return null;
  return isCloudVideo(match.videoUrl) ? "cloud" : "local";
}

/** The games the filter keeps. `attention` says which games need it. */
export function filterLibrary<M extends StoredMatch>(
  matches: readonly M[],
  f: LibraryFilter,
  ctx: { teamName: string | null; attention: (m: M) => boolean },
): M[] {
  return matches.filter((m) => {
    if (f.scope !== "all" && ctx.teamName) {
      const played = teamSide(m, ctx.teamName) !== null;
      if (f.scope === "team" ? !played : played) return false;
    }
    if (f.leagues.length > 0 && !f.leagues.includes(m.leagueId ?? "")) return false;
    if (f.seasons.length > 0 && !f.seasons.includes(m.seasonId ?? "")) return false;
    if (f.video.length > 0) {
      const kind = videoKind(m);
      if (!kind || !f.video.includes(kind)) return false;
    }
    if (f.attention && !ctx.attention(m)) return false;
    return true;
  });
}

/** Newest game first; a game without a date last, newest import first among equals. */
export function byGameDate<M extends Pick<StoredMatch, "date" | "id">>(matches: readonly M[], created?: (m: M) => string): M[] {
  return [...matches].sort((a, b) => {
    const da = a.date || "";
    const db = b.date || "";
    if (da !== db) return da < db ? 1 : -1;
    const ca = created?.(a) ?? "";
    const cb = created?.(b) ?? "";
    return ca < cb ? 1 : ca > cb ? -1 : 0;
  });
}

export interface MonthGroup<M> {
  /** "2026-12", or "" for games without a date. */
  key: string;
  games: M[];
}

/** Games in month groups, in the order given (sort first). */
export function groupByMonth<M extends Pick<StoredMatch, "date">>(matches: readonly M[]): MonthGroup<M>[] {
  const groups: MonthGroup<M>[] = [];
  for (const m of matches) {
    const key = /^\d{4}-\d{2}/.test(m.date) ? m.date.slice(0, 7) : "";
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.games.push(m);
    else groups.push({ key, games: [m] });
  }
  return groups;
}
