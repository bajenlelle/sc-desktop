/**
 * Copy for the mobile My highlights screen's personal card. Pure, so it is
 * tested here; the counts come from `getMyClubPlayCounts` (highlight-pitch-db.ts).
 */
import type { ClubPlayCounts } from "./highlight-pitch-db";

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
