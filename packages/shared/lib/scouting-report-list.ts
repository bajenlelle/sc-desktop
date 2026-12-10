/**
 * The Reports list: every scouting report a coach has in a space, shared or
 * still a draft, one row per playlist. Pure: the desktop reads the rows
 * (lib/scouting-reports-db.ts, lib/report-drafts-db.ts) and the space's
 * playlists, and this merges them.
 */
import { foldForSearch } from "./league-teams";
import { formatCardDate } from "./stats-card";
import { cleanShirtNumber, type ReportGame, type ReportTeam } from "./report-draft";
import type { GeniusFixture } from "./genius";
import { teamReportName } from "./team-report";

/** A published report as the list reads it (`scouting_reports`, owner only). */
export interface ReportRow {
  id: string;
  /** Null once the playlist was deleted. */
  playlistId: string | null;
  title: string;
  updatedAt: string;
  /** Null for a kept report, which never expires. */
  expiresAt: string | null;
  revokedAt: string | null;
  opens: number;
}

/** A playlist's draft as the list reads it (`scouting_report_drafts`). */
export interface ReportDraftRow {
  playlistId: string;
  updatedAt: string;
  /** Null: the playlist's name. */
  title: string | null;
  players: number;
  /** The league team the report was started for (lib/report-draft.ts); absent where it wasn't read. */
  team?: ReportTeam | null;
  /** The game it prepares for. */
  game?: ReportGame | null;
  /** The players it is about, in report order, with the number the report gives each (at most REPORT_LIST_FACES). */
  faces?: ReportListFace[];
}

/** A player a report is about, as the list shows them: a face (by id) with their shirt number. */
export interface ReportListFace {
  id: string;
  name: string;
  number: string | null;
}

/** How many faces a list item keeps. */
export const REPORT_LIST_FACES = 5;

/**
 * The players of a stored draft's `sections` (read raw, as the list reads only that part of the
 * content), with the coach's number where there is one. Anything unreadable is skipped.
 */
export function draftFaces(sections: unknown, max = REPORT_LIST_FACES): ReportListFace[] {
  if (!Array.isArray(sections)) return [];
  const out: ReportListFace[] = [];
  for (const s of sections) {
    if (out.length >= max) break;
    if (typeof s !== "object" || s === null) continue;
    const { player, number } = s as { player?: unknown; number?: unknown };
    if (typeof player !== "object" || player === null) continue;
    const p = player as { id?: unknown; name?: unknown; number?: unknown };
    if (typeof p.id !== "string" || typeof p.name !== "string") continue;
    const own = number === null ? null : typeof number === "string" ? cleanShirtNumber(number) : undefined;
    out.push({ id: p.id, name: p.name, number: own !== undefined ? own : typeof p.number === "string" ? p.number : null });
  }
  return out;
}

export type ReportListStatus = "live" | "expired" | "stopped" | "draft";

export interface ReportListItem {
  playlistId: string;
  playlistName: string;
  /** Null for a draft never shared. */
  reportId: string | null;
  title: string;
  status: ReportListStatus;
  /** Null for a kept report and for a draft. */
  expiresAt: string | null;
  /** When an expired or stopped report ended. */
  endedAt: string | null;
  opens: number;
  players: number;
  /** The later of the report's and the draft's last change: the list's order. */
  changedAt: string;
  /**
   * The report owns its clips (its playlist is `kind = 'report'`, never listed
   * as a playlist); false for a report made on a playlist the coach keeps.
   */
  ownClips: boolean;
  /** The league team it was started for; null for a report on no team (or one read without it). */
  team: ReportTeam | null;
  /** The game it prepares for; null without one. */
  game: ReportGame | null;
  /** The players it is about, with their numbers in this report. */
  faces: ReportListFace[];
}

/** A playlist as the list reads it: its name, and for a report's own clips their kind and when they were made. */
export interface ReportListPlaylist {
  id: string;
  name: string;
  kind?: "report";
  createdAt?: string | null;
}

export type ReportListFilter = "all" | "shared" | "drafts";

const time = (iso: string) => new Date(iso).getTime();

/**
 * One item per playlist in `playlists` (the space's): its report that is not
 * switched off, else its latest stopped one, else its draft. Reports and
 * drafts of other playlists (another space, or deleted) are left out. Most
 * recently changed first.
 */
export function mergeReportList(
  reports: ReportRow[],
  drafts: ReportDraftRow[],
  playlists: ReportListPlaylist[],
  now: Date,
): ReportListItem[] {
  const names = new Map(playlists.map((p) => [p.id, p.name]));
  const byId = new Map(playlists.map((p) => [p.id, p]));

  const latest = new Map<string, ReportRow>();
  for (const r of reports) {
    if (!r.playlistId || !names.has(r.playlistId)) continue;
    const seen = latest.get(r.playlistId);
    if (!seen || beats(r, seen)) latest.set(r.playlistId, r);
  }
  const draftFor = new Map(drafts.filter((d) => names.has(d.playlistId)).map((d) => [d.playlistId, d]));

  const items: ReportListItem[] = [];
  // A report's own clips are a report from the start, before its first edit writes a draft.
  const ownReports = playlists.filter((p) => p.kind === "report").map((p) => p.id);
  for (const playlistId of new Set([...latest.keys(), ...draftFor.keys(), ...ownReports])) {
    const playlistName = names.get(playlistId)!;
    const r = latest.get(playlistId);
    const d = draftFor.get(playlistId);
    const ownClips = byId.get(playlistId)?.kind === "report";
    const changedAt =
      [r?.updatedAt, d?.updatedAt].filter((t): t is string => !!t).sort((a, b) => time(b) - time(a))[0] ??
      byId.get(playlistId)?.createdAt ??
      now.toISOString();
    if (r) {
      const status: ReportListStatus = r.revokedAt
        ? "stopped"
        : r.expiresAt !== null && time(r.expiresAt) <= now.getTime()
          ? "expired"
          : "live";
      items.push({
        playlistId,
        playlistName,
        reportId: r.id,
        // The coach's name for it: a rename since sharing shows here at once (the link keeps its title until shared again).
        title: d?.title ?? r.title,
        status,
        expiresAt: r.expiresAt,
        endedAt: status === "stopped" ? r.revokedAt : status === "expired" ? r.expiresAt : null,
        opens: r.opens,
        players: d?.players ?? 0,
        changedAt,
        ownClips,
        team: d?.team ?? null,
        game: d?.game ?? null,
        faces: d?.faces ?? [],
      });
    } else {
      items.push({
        playlistId,
        playlistName,
        reportId: null,
        title: d?.title ?? playlistName,
        status: "draft",
        expiresAt: null,
        endedAt: null,
        opens: 0,
        players: d?.players ?? 0,
        changedAt,
        ownClips,
        team: d?.team ?? null,
        game: d?.game ?? null,
        faces: d?.faces ?? [],
      });
    }
  }
  return items.sort((a, b) => time(b.changedAt) - time(a.changedAt));
}

/** A playlist has at most one report not switched off; it wins, else the latest change. */
function beats(a: ReportRow, b: ReportRow): boolean {
  if (!a.revokedAt !== !b.revokedAt) return !a.revokedAt;
  return time(a.updatedAt) > time(b.updatedAt);
}

/** The list under its filter and search (every word in the title or playlist name, case and accents ignored). */
export function filterReportList(items: ReportListItem[], filter: ReportListFilter, query: string): ReportListItem[] {
  const words = foldForSearch(query).split(" ").filter(Boolean);
  return items.filter((i) => {
    if (filter === "shared" && i.status === "draft") return false;
    if (filter === "drafts" && i.status !== "draft") return false;
    const text = foldForSearch(`${i.title} ${i.playlistName}`);
    return words.every((w) => text.includes(w));
  });
}

/** The row's status line: "Shared · expires 26 Nov 2026", "Expired 5 Nov 2026", "Stopped 3 Nov 2026", "Draft". */
export function reportStatusLabel(item: ReportListItem): string {
  switch (item.status) {
    case "live":
      return item.expiresAt === null ? "Shared · never expires" : `Shared · expires ${formatCardDate(item.expiresAt)}`;
    case "expired":
      return `Expired ${formatCardDate(item.endedAt ?? "")}`;
    case "stopped":
      return `Stopped ${formatCardDate(item.endedAt ?? "")}`;
    case "draft":
      return "Draft";
  }
}

export type ReportListGroupKey = "coming" | "played" | "none";

export interface ReportListGroup {
  key: ReportListGroupKey;
  items: ReportListItem[];
}

/** A played game stays "coming up" until three hours after its start: the report is still the one for today. */
const GAME_LENGTH_MS = 3 * 60 * 60 * 1000;

/** The game has been played (three hours after its start). */
export function gamePlayed(game: Pick<ReportGame, "at">, now: Date): boolean {
  return time(game.at) + GAME_LENGTH_MS <= now.getTime();
}

/**
 * The list by the game each report prepares for: Coming up (soonest first),
 * Played (latest first), then the reports with no game (latest change
 * first, as the list comes). Empty groups are left out.
 */
export function groupReportList(items: readonly ReportListItem[], now: Date): ReportListGroup[] {
  const coming: ReportListItem[] = [];
  const played: ReportListItem[] = [];
  const none: ReportListItem[] = [];
  for (const i of items) {
    if (!i.game) none.push(i);
    else if (gamePlayed(i.game, now)) played.push(i);
    else coming.push(i);
  }
  coming.sort((a, b) => time(a.game!.at) - time(b.game!.at));
  played.sort((a, b) => time(b.game!.at) - time(a.game!.at));
  const groups: ReportListGroup[] = [
    { key: "coming", items: coming },
    { key: "played", items: played },
    { key: "none", items: none },
  ];
  return groups.filter((g) => g.items.length > 0);
}

/** A report's game as the league's fixture list has it, from the space's side (the opponent's opponent). */
export interface ReportGameFacts {
  /** The opponent's crest from the fixture; null when the fixture has none. */
  crest: string | null;
  /** The final score once the game is complete: ours (the other side's) first. */
  score: { own: number; their: number } | null;
  /** W or L for the space's team; null before the game or for a draw. */
  outcome: "W" | "L" | null;
}

/** The report's game in the competition's fixtures (the report is about `teamId`); null when it isn't there. */
export function reportGameFacts(fixtures: readonly GeniusFixture[], game: Pick<ReportGame, "id">, teamId: number): ReportGameFacts | null {
  const f = fixtures.find((x) => String(x.matchId) === game.id);
  if (!f) return null;
  const their = f.competitors.find((c) => c.teamId === teamId);
  const own = f.competitors.find((c) => c.teamId !== teamId);
  if (!their) return null;
  const crest = their.logoUrl?.trim() ? their.logoUrl : null;
  const a = Number.parseInt(own?.scoreString ?? "", 10);
  const b = Number.parseInt(their.scoreString ?? "", 10);
  const complete = f.matchStatus === "COMPLETE" && Number.isFinite(a) && Number.isFinite(b);
  const score = complete ? { own: a, their: b } : null;
  return { crest, score, outcome: score ? (score.own > score.their ? "W" : score.own < score.their ? "L" : null) : null };
}

/** Midnight of the day, on this computer's clock. */
function dayStart(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** How far off a game is, in days on the local calendar: "Today", "Tomorrow", "In 3 days"; null once it is past. */
export function gameCountdown(at: string, now: Date): string | null {
  const days = Math.round((dayStart(time(at)) - dayStart(now.getTime())) / 86_400_000);
  if (days < 0) return null;
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return `In ${days} days`;
}

/**
 * The name a Reports row shows. A report still named the way it was made ("AIK", or "AIK · Sat 28 Nov"
 * for its own game) shows the team alone, as the day has its own column; any other name (a rename, a
 * copy's "… copy", a report whose game changed) shows whole, so two reports on one team never read alike.
 */
export function reportListName(item: Pick<ReportListItem, "title" | "team" | "game">): string {
  const team = item.team?.name;
  if (!team) return item.title;
  const title = item.title.trim();
  if (title === team.trim() || title === teamReportName(team, item.game)) return team;
  return item.title;
}
