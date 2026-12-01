/**
 * The mobile My highlights screen's personal card: the player's league season
 * as a box-score strip (the scouting report's season card, built the same
 * way), and the older club-count copy. Pure, so it is tested here.
 */
import type { ClubPlayCounts } from "./highlight-pitch-db";
import type { HostedSeasonPlayer } from "./hosted-stats";
import type { League } from "../types/league";
import { cardContent, type StatsCardSeason } from "./stats-card";
import { makeSeasonCard } from "./stats-card-data";

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * "14 plays in 3 of your club's games: 9 baskets, 3 steals, 2 blocks.", leaving out the parts that are zero, or
 * null when there is nothing to count.
 */
export function playCountLine(c: ClubPlayCounts | null | undefined): string | null {
  if (!c || c.plays <= 0 || c.games <= 0) return null;
  const parts = [
    c.baskets > 0 ? count(c.baskets, "basket", "baskets") : null,
    c.steals > 0 ? count(c.steals, "steal", "steals") : null,
    c.blocks > 0 ? count(c.blocks, "block", "blocks") : null,
  ].filter(Boolean);
  const games = c.games === 1 ? "1 of your club's games" : `${c.games} of your club's games`;
  return `${count(c.plays, "play", "plays")} in ${games}: ${parts.join(", ")}.`;
}

/** "34 plays in 5 of your club's games", or null when there is nothing to count (the stat strip's context). */
export function playCountContext(c: ClubPlayCounts | null | undefined): string | null {
  if (!c || c.plays <= 0 || c.games <= 0) return null;
  return `${count(c.plays, "play", "plays")} in ${c.games === 1 ? "1 of your club's games" : `${c.games} of your club's games`}`;
}

/** The kinds of play as stat cells (BASKETS 26, STEALS 6, BLOCKS 2), leaving out the ones with none. */
export function playCountCells(c: ClubPlayCounts | null | undefined): { label: string; value: string }[] {
  if (!c) return [];
  return [
    { label: "Baskets", value: c.baskets },
    { label: "Steals", value: c.steals },
    { label: "Blocks", value: c.blocks },
  ]
    .filter((x) => x.value > 0)
    .map((x) => ({ label: x.label, value: String(x.value) }));
}

/** The Genius competition a roster season belongs to, named as a stats card names it; null outside the catalogue. */
export function rosterCompetition(leagues: League[], leagueId: string, seasonId: string): StatsCardSeason | null {
  const league = leagues.find((l) => l.id === leagueId && l.provider !== "profixio");
  const season = league?.seasons.find((s) => s.id === seasonId && s.provider !== "profixio");
  if (!league || !season || !season.competitionId) return null;
  return { competitionId: season.competitionId, leagueId, seasonId, label: `${league.name} ${season.label}` };
}

/**
 * The player's season as the strip under their card: the same cells and
 * context line a scouting report's season card shows ("Season averages ·
 * Superettan Herr 2026/27 · 12 games"; PTS first, then what stands out).
 */
export function seasonStrip(
  season: StatsCardSeason,
  player: { personId: string; name: string; number: string | null; teamName: string | null },
  line: HostedSeasonPlayer,
): { cells: { label: string; value: string }[]; context: string } {
  const card = makeSeasonCard(season, { id: player.personId, name: player.name, number: player.number, teamId: null, teamName: player.teamName ?? "" }, line);
  const content = cardContent(card);
  return { cells: content.cells, context: content.context };
}
