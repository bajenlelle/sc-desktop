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
