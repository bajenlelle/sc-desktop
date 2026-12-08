/**
 * Where a player stands in their league: their place per stat among the
 * players who have played enough, from the federation's season page
 * (hosted-stats.ts). The `genius` function imports this file directly, so it
 * has no runtime imports: only types, which compile away.
 */
import type { SeasonLine } from "./stat-lines";

export type RankedStat = "ppg" | "rpg" | "apg" | "spg" | "bpg";

export const RANKED_STATS: readonly RankedStat[] = ["ppg", "rpg", "apg", "spg", "bpg"];

export interface LeagueRank {
  /** 1 = the league's best; ties share a place. */
  rank: number;
  /** Players ranked (those who played enough). */
  of: number;
}

/** A league player's season line, keyed as the season page keys players. */
export interface RankablePlayer {
  personId: string;
  line: Pick<SeasonLine, "gp" | RankedStat>;
}

/**
 * The player's place for each stat among the players with at least half the
 * league's most games played (so a two-game player can't top the table).
 * Empty when the player isn't on the page or hasn't played enough.
 */
export function leagueRanks(players: readonly RankablePlayer[], personId: string): Partial<Record<RankedStat, LeagueRank>> {
  const maxGp = players.reduce((m, p) => Math.max(m, p.line.gp), 0);
  const qualified = players.filter((p) => p.line.gp >= Math.ceil(maxGp / 2));
  const me = qualified.find((p) => p.personId === personId);
  if (!me) return {};
  const out: Partial<Record<RankedStat, LeagueRank>> = {};
  for (const stat of RANKED_STATS) {
    const mine = me.line[stat];
    if (mine === null || mine === undefined) continue;
    const better = qualified.filter((p) => (p.line[stat] ?? -Infinity) > mine).length;
    out[stat] = { rank: better + 1, of: qualified.length };
  }
  return out;
}

/** How a rank reads: a place in the top ten, a top share up to half the league, else nothing worth saying. */
export type RankLabel = { kind: "place"; place: number } | { kind: "top"; percent: number };

export function rankLabel(r: LeagueRank | undefined): RankLabel | null {
  if (!r || r.of < 10) return null;
  if (r.rank <= 10) return { kind: "place", place: r.rank };
  const share = (r.rank / r.of) * 100;
  if (share > 50) return null;
  // Rounded up to a step of 5 above 10 %, so "topp 22 %" never claims more than it is.
  const percent = share <= 10 ? Math.ceil(share) : Math.ceil(share / 5) * 5;
  return { kind: "top", percent };
}

/** The stat the player ranks best in (lowest place), for the page's one fact line. */
export function bestRank(ranks: Partial<Record<RankedStat, LeagueRank>>): { stat: RankedStat; rank: LeagueRank } | null {
  let best: { stat: RankedStat; rank: LeagueRank } | null = null;
  for (const stat of RANKED_STATS) {
    const r = ranks[stat];
    if (r && (!best || r.rank < best.rank.rank)) best = { stat, rank: r };
  }
  return best;
}
