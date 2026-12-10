/**
 * A scouting report started from a team (docs/scouting-reports.md, "Starting
 * from a team"): the Team page's New report, Teams' next game and Reports'
 * New report make a playlist and a draft that already knows the opponent,
 * the game it prepares for, what stands out about the team and the players
 * worth a section. The coach edits from there.
 *
 * Pure: the desktop reads the season, the roster and the keys, and writes
 * the playlist and the draft (apps/desktop/src/lib/team-report.ts).
 */
import {
  addSections,
  emptyDraft,
  GAMES_BLOCK,
  KEYS_BLOCK,
  PLAYERS_BLOCK,
  PROFILE_BLOCK,
  REPORT_TITLE_MAX,
  sectionPlayer,
  setOpponent,
  setStats,
  TEAM_SECTION,
  type ReportBlock,
  type ReportDraft,
  type ReportGame,
  type ReportTeam,
} from "./report-draft";
import type { GeniusFixture, GeniusPlayer } from "./genius";
import type { ReportDraftRow } from "./scouting-report-list";
import type { StatsCardPlayer, StatsCardSeason, StatsCardSpec } from "./stats-card";
import type { HostedSeasonPlayer } from "./hosted-stats";
import { makeSeasonCard } from "./stats-card-data";
import { keySentence, type TeamKey, type TeamKeys } from "./team-keys";
import type { TeamPlayerRow, WhoDoesWhat } from "./team-players";

/** The players a new report starts with. */
export const REPORT_START_PLAYERS = 3;
/** The keys its intro starts with. */
export const REPORT_START_KEYS = 3;

/** "Sat 28 Nov", as the Teams pages write a game still to play. */
export function reportGameDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

/** The playlist's name, which the report takes as its title: "AIK · Sat 28 Nov", or "AIK" without a game. */
export function teamReportName(teamName: string, game: ReportGame | null): string {
  const name = teamName.trim() || "Opponent";
  return game?.at ? `${name} · ${reportGameDay(game.at)}` : name;
}

/**
 * Who a new report starts with: the team's leading three-point shooter,
 * offensive rebounder and free-throw getter (the players who most change
 * how you defend), then the players with the most minutes. Each once, at
 * most `max`.
 */
export function pickReportPlayers(rows: readonly TeamPlayerRow[], who: WhoDoesWhat, max = REPORT_START_PLAYERS): TeamPlayerRow[] {
  const byId = new Map(rows.map((r) => [r.personId, r]));
  const picked: TeamPlayerRow[] = [];
  const take = (personId: string | undefined) => {
    const row = personId === undefined ? undefined : byId.get(personId);
    if (!row || picked.length >= max || picked.includes(row)) return;
    picked.push(row);
  };
  take(who.threes[0]?.personId);
  take(who.offensiveGlass[0]?.personId);
  take(who.toTheLine[0]?.personId);
  for (const r of rows) take(r.personId);
  return picked;
}

/**
 * The Keys a new report starts with: up to three of the team's keys, surest
 * first, a line each, which the coach rewrites. Empty when the keys say
 * nothing yet (under five games, or nothing that qualifies).
 */
export function teamReportKeys(keys: TeamKeys | null, where: string | null, max = REPORT_START_KEYS): string {
  if (!keys || keys.status !== "ready") return "";
  const all: TeamKey[] = [...keys.withBall, ...keys.withoutBall].sort((a, b) => b.score - a.score);
  return all
    .map((k) => keySentence(k, where))
    .filter((s) => s !== "")
    .slice(0, max)
    .join("\n");
}

/** The sections a report started from a team reads in: Keys, the players, Their actions; the season's numbers there to show. */
export function teamReportBlocks(keysText: string): ReportBlock[] {
  return [
    { id: KEYS_BLOCK, kind: "keys", hidden: false, text: keysText },
    { id: PLAYERS_BLOCK, kind: "players", hidden: false },
    { id: TEAM_SECTION, kind: "actions", hidden: false },
    { id: PROFILE_BLOCK, kind: "profile", hidden: true },
    { id: GAMES_BLOCK, kind: "games", hidden: true },
  ];
}

/** A roster row as a report section names its player. */
export function reportPlayerOf(row: TeamPlayerRow, teamName: string): StatsCardPlayer {
  return { id: row.personId, name: row.name, number: row.number, teamId: null, teamName };
}

/**
 * The team's newest played game in the fixtures (the one whose shirt numbers they most likely wear next),
 * or null when they haven't played one.
 */
export function latestPlayedGame(fixtures: readonly GeniusFixture[], teamId: number): GeniusFixture | null {
  let best: GeniusFixture | null = null;
  for (const f of fixtures) {
    if (f.matchStatus !== "COMPLETE" || !f.competitors.some((c) => c.teamId === teamId)) continue;
    if (!best || f.matchTimeUTC > best.matchTimeUTC) best = f;
  }
  return best;
}

/** The team's players' shirt numbers in one game (the match's participants), by personId. */
export function gameShirtNumbers(players: readonly Pick<GeniusPlayer, "personId" | "shirtNumber" | "teamId">[], teamId: number): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of players) {
    const n = (p.shirtNumber ?? "").trim();
    if (p.teamId === teamId && /^\d{1,3}$/.test(n)) out.set(String(p.personId), n);
  }
  return out;
}

/** Each player with the number a game gives them, where the roster had none (the league's rosters often don't). */
export function withGameNumbers<T extends { player: StatsCardPlayer }>(players: readonly T[], numbers: ReadonlyMap<string, string>): T[] {
  return players.map((p) => (p.player.number || !numbers.has(p.player.id) ? p : { ...p, player: { ...p.player, number: numbers.get(p.player.id)! } }));
}

export interface TeamReportStart {
  team: ReportTeam;
  game: ReportGame | null;
  /** In report order, each with its season card (null where it couldn't be made). */
  players: readonly { player: StatsCardPlayer; stats: StatsCardSpec | null }[];
  /** The Keys section's words (teamReportKeys). */
  keys: string;
}

/** The draft a report started from a team is saved with. */
export function buildTeamReportDraft(start: TeamReportStart, newId?: () => string): ReportDraft {
  let draft: ReportDraft = { ...emptyDraft(), team: start.team, game: start.game, blocks: teamReportBlocks(start.keys) };
  draft = setOpponent(draft, start.team.name);
  draft = addSections(
    draft,
    start.players.map((p) => p.player),
    newId,
  );
  for (const p of start.players) {
    const section = draft.sections.find((s) => s.player.id === p.player.id);
    if (section && p.stats) draft = setStats(draft, section.id, p.stats);
  }
  return draft;
}

/**
 * The report this team already has in this space: the one for `gameId`, or,
 * without a game, the one started for the team with no game. The newest
 * when there are several; null when there is none. `inSpace` is the space's
 * playlist ids (a draft belongs to its playlist's space).
 */
export function findTeamReport(
  rows: readonly ReportDraftRow[],
  inSpace: ReadonlySet<string>,
  team: Pick<ReportTeam, "competitionId" | "teamId">,
  gameId: string | null,
): string | null {
  let best: ReportDraftRow | null = null;
  for (const r of rows) {
    if (!inSpace.has(r.playlistId) || !r.team) continue;
    if (r.team.competitionId !== team.competitionId || r.team.teamId !== team.teamId) continue;
    if (gameId === null ? !!r.game : r.game?.id !== gameId) continue;
    if (!best || r.updatedAt > best.updatedAt) best = r;
  }
  return best?.playlistId ?? null;
}

// ---------------------------------------------------------------------------
// Duplicating a report (meeting the same team again)
// ---------------------------------------------------------------------------

/**
 * A copy of a report's draft for its next use: everything as it was (sections with players, notes and
 * the coach's numbers, keys and the coach's own sections, what is hidden, where each clip sits and in
 * what order, the team) with the new game and title. Clip keys are `matchId:eventId`, so the copied
 * clips land where they were.
 */
export function duplicateReportDraft(draft: ReportDraft, next: { game: ReportGame | null; title: string | null }): ReportDraft {
  const copy = structuredClone(draft);
  return { ...copy, game: next.game, title: next.title };
}

/**
 * A copy's name: a report on a league team for a game is named for that game ("AIK · Sat 20 Dec", as a
 * new team report); anything else is the source's name with " copy", as the Finder names a duplicate.
 */
export function duplicateReportName(source: { title: string; team: Pick<ReportTeam, "name"> | null }, game: ReportGame | null): string {
  if (source.team && game) return teamReportName(source.team.name, game);
  const base = source.title.trim() || "Untitled report";
  const suffix = " copy";
  return base.length + suffix.length <= REPORT_TITLE_MAX ? `${base}${suffix}` : `${base.slice(0, REPORT_TITLE_MAX - suffix.length).trimEnd()}${suffix}`;
}

/**
 * The game a copy prepares for: the next game against the space's team, unless that is the source's own
 * game (the source is the report for it) or there is none.
 */
export function duplicateGame(sourceGame: ReportGame | null, nextGame: ReportGame | null): ReportGame | null {
  if (!nextGame || nextGame.id === sourceGame?.id) return null;
  return nextGame;
}

/**
 * The coach's latest report on a team for another game than `exceptGameId` (or for none): what a new
 * report for that game can start from. Null when there is none in the space.
 */
export function lastTeamReport(
  rows: readonly ReportDraftRow[],
  inSpace: ReadonlySet<string>,
  team: Pick<ReportTeam, "competitionId" | "teamId">,
  exceptGameId: string | null,
): ReportDraftRow | null {
  let best: ReportDraftRow | null = null;
  for (const r of rows) {
    if (!inSpace.has(r.playlistId) || !r.team) continue;
    if (r.team.competitionId !== team.competitionId || r.team.teamId !== team.teamId) continue;
    if (exceptGameId !== null && r.game?.id === exceptGameId) continue;
    if (!best || r.updatedAt > best.updatedAt) best = r;
  }
  return best;
}

/**
 * The draft with each player's season card made again from today's line of the same competition (the
 * card's columns, heading, details and note kept); a game card, a card of another competition, or a
 * player today's page doesn't list stays as it was.
 */
export function refreshSeasonCards(draft: ReportDraft, lines: ReadonlyMap<string, HostedSeasonPlayer>, season: StatsCardSeason): ReportDraft {
  let changed = false;
  const sections = draft.sections.map((s) => {
    const card = s.stats;
    if (!card || card.scope !== "season" || card.season.competitionId !== season.competitionId) return s;
    const line = lines.get(s.player.id);
    if (!line) return s;
    changed = true;
    const stats = makeSeasonCard(season, sectionPlayer(s), line, { columns: card.columns, heading: card.heading, details: card.details, note: card.note ?? null });
    return { ...s, stats };
  });
  return changed ? { ...draft, sections } : draft;
}
