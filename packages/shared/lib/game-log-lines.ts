/**
 * A player's game log as words: the minutes and shooting splits, the small
 * line under the opponent, and which points total is the season's record.
 * Shared by the web's GameLog and the mobile Me tab, with the copy in
 * player-copy.ts.
 */
import { gameRebounds, type GameLine } from "./stat-lines";
import type { PlayerGame } from "./player-games";
import type { PlayerCopy, Shooting } from "./player-copy";

/** A game's minutes (rounded from seconds) and made/attempted splits ("8/14"), null where the box score has none. */
export function gameShooting(line: GameLine): Shooting {
  const split = (made: number | null, att: number | null) => (made !== null && att !== null && att > 0 ? `${made}/${att}` : null);
  return {
    min: line.min !== null && line.min > 0 ? Math.round(line.min / 60) : null,
    fg: split(line.fgm, line.fga),
    three: split(line.tpm, line.tpa),
    ft: split(line.ftm, line.fta),
  };
}

/** The row's small line: everything but the points, which stand on their own at the right. Three stats at most. */
export function gameSmallLine(game: PlayerGame, t: PlayerCopy): string {
  if (game.status === "dnp") return t.didNotPlay;
  if (game.status === "unknown" || !game.line) return t.unknownLine;
  const l = game.line;
  const parts: [Parameters<PlayerCopy["stat"]>[0], number | null][] = [
    ["reb", gameRebounds(l)],
    ["ast", l.ast],
    ["stl", l.stl],
    ["blk", l.blk],
  ];
  return parts
    .filter(([, v]) => v !== null && v > 0)
    .slice(0, 3)
    .map(([s, v]) => `${v} ${t.stat(s, v!)}`)
    .join(" · ");
}

/** The season's most points in one game, or 0 when no game has points; every game with that total carries "Record". */
export function pointsRecord(games: PlayerGame[]): number {
  return Math.max(0, ...games.map((g) => (g.status === "played" && g.line ? g.line.pts : 0)));
}

/** The points of a played game, else null (did not play, or no box score). */
export function gamePoints(game: PlayerGame): number | null {
  return game.status === "played" && game.line ? game.line.pts : null;
}
