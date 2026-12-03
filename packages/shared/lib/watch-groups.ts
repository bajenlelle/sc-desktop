/**
 * Which game each clip of a multi-game playlist comes from, as the mobile
 * watch list shows it. When every game's clips sit together, the list gets
 * one heading per game ("ALVIKS vs FRYSHUSET · 2 Nov · 6 clips"); when the
 * coach mixed games (a game comes back after another), headings would
 * repeat, so each row names its game instead ("ALV–FRY"). One game: neither.
 * Pure, so tested.
 */
import type { StoredMatch } from "../types/match";
import { shortTeamName, teamShortCode } from "./team-names";
import { teamTint, type WatchItem } from "./watch-queue";

export interface GameHeading {
  matchId: string;
  home: string;
  away: string;
  homeCode: string;
  awayCode: string;
  /** Each side's colour as the coach set it at import ("#rrggbb"), else the team's palette pick. */
  homeTint: string;
  awayTint: string;
  /** The game's date (ISO), when known. */
  date: string | null;
  /** The game's clips in the playlist. */
  count: number;
  /** The game's title, for a game whose teams aren't known (a heading then shows this). */
  title: string;
}

export type WatchGameGroups =
  | { mode: "none" }
  | { mode: "headings"; at: Map<number, GameHeading> }
  | { mode: "inline"; label: Map<number, string> };

type MatchFor = (matchId: string) => Pick<StoredMatch, "title" | "date" | "homeTeam" | "awayTeam"> | undefined;

function hex(raw: string | undefined): string | null {
  const v = raw?.trim() ?? "";
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return `#${[...v.slice(1)].map((c) => c + c).join("")}`.toLowerCase();
  return null;
}

function heading(matchId: string, count: number, matchFor: MatchFor): GameHeading {
  const m = matchFor(matchId);
  const home = shortTeamName(m?.homeTeam.name ?? "");
  const away = shortTeamName(m?.awayTeam.name ?? "");
  return {
    matchId,
    home,
    away,
    homeCode: teamShortCode(m?.homeTeam.name ?? ""),
    awayCode: teamShortCode(m?.awayTeam.name ?? ""),
    homeTint: hex(m?.homeTeam.color) ?? teamTint(m?.homeTeam.name ?? matchId),
    awayTint: hex(m?.awayTeam.color) ?? teamTint(m?.awayTeam.name ?? `${matchId}:away`),
    date: m?.date || null,
    count,
    title: m?.title || "Game",
  };
}

/** "ALV–FRY", or the game's title for a game whose teams aren't known. */
function inlineLabel(matchId: string, matchFor: MatchFor): string {
  const m = matchFor(matchId);
  const home = teamShortCode(m?.homeTeam.name ?? "");
  const away = teamShortCode(m?.awayTeam.name ?? "");
  return home && away ? `${home}–${away}` : m?.title || "Game";
}

/**
 * Keys are indexes into `items` (the list's own order). Text cards neither
 * break a game's run nor count as clips.
 */
export function watchGameGroups(items: WatchItem[], matchFor: MatchFor): WatchGameGroups {
  const runs: { matchId: string; first: number }[] = [];
  const counts = new Map<string, number>();
  items.forEach((item, i) => {
    if (item.kind !== "clip") return;
    counts.set(item.matchId, (counts.get(item.matchId) ?? 0) + 1);
    if (runs[runs.length - 1]?.matchId !== item.matchId) runs.push({ matchId: item.matchId, first: i });
  });
  if (counts.size < 2) return { mode: "none" };

  if (runs.length === counts.size) {
    const at = new Map<number, GameHeading>();
    for (const run of runs) at.set(run.first, heading(run.matchId, counts.get(run.matchId) ?? 0, matchFor));
    return { mode: "headings", at };
  }

  const label = new Map<number, string>();
  items.forEach((item, i) => {
    if (item.kind === "clip") label.set(i, inlineLabel(item.matchId, matchFor));
  });
  return { mode: "inline", label };
}
