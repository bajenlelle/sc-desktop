/**
 * A player's own season, as the `genius` function's player_games action
 * returns it: the finished games of every team the player is listed on this
 * season, each with that player's line from the public box score. Pure — the
 * web's "Your games" renders what this builds.
 */
import { fixtureToScheduleGame, type GeniusFixture } from './genius';
import { gameRebounds, type GameLine } from './stat-lines';
import { fromTeamSide, type TeamGame } from './team-games';
import type { LeagueRank, RankedStat } from './player-ranks';

/** One player's row in a game's box score. */
export interface BoxEntry {
  teamId: string | null;
  number: string | null;
  line: GameLine;
}

/** One league season the player is listed in. */
export interface PlayerSeasonGames {
  leagueId: string;
  seasonId: string;
  competitionId: number;
  /** The player's team id(s) in that competition. */
  teamIds: string[];
  /** Finished games only. */
  fixtures: GeniusFixture[];
  /** Absent from functions before the redesign. */
  leagueName?: string;
  /** The player's place per stat in the league; empty when they haven't played enough. */
  ranks?: Partial<Record<RankedStat, LeagueRank>>;
  /** The player's line on the league's season page (games, starts, minutes and the ranked averages), when it lists them. */
  season?: LeagueSeasonLine | null;
}

export interface LeagueSeasonLine {
  gp: number;
  gs: number | null;
  mpg: number | null;
  ppg?: number;
  rpg?: number | null;
  apg?: number | null;
  spg?: number | null;
  bpg?: number | null;
}

/** The player_games response. */
export interface PlayerGamesResponse {
  seasons: PlayerSeasonGames[];
  /**
   * By matchId: the player's entry, null when the box score is there but the
   * player isn't in it, and no key when the page couldn't be read this time.
   */
  lines: Record<string, BoxEntry | null>;
}

/** played: on court. dnp: listed, or absent from the box. unknown: the box score couldn't be read. */
export type PlayerGameStatus = 'played' | 'dnp' | 'unknown';

export interface PlayerGame {
  team: TeamGame;
  leagueId: string;
  competitionId: number;
  status: PlayerGameStatus;
  /** Only when played. */
  line: GameLine | null;
  /** The shirt number in this game, when the box score has it. */
  number: string | null;
}

/** On the box score but never on court: 0 minutes and no points. */
export function didNotPlay(line: GameLine): boolean {
  return (line.min ?? 0) === 0 && line.pts === 0;
}

/** Every finished game across the player's seasons, newest first. */
export function playerGames(res: PlayerGamesResponse): PlayerGame[] {
  const out: PlayerGame[] = [];
  for (const season of res.seasons) {
    const teamIds = new Set(season.teamIds);
    for (const fixture of season.fixtures) {
      const team = fromTeamSide(fixtureToScheduleGame(fixture), teamIds);
      if (!team) continue;
      const key = String(fixture.matchId);
      const entry = res.lines[key];
      const status: PlayerGameStatus = !(key in res.lines)
        ? 'unknown'
        : entry && !didNotPlay(entry.line)
          ? 'played'
          : 'dnp';
      out.push({
        team,
        leagueId: season.leagueId,
        competitionId: season.competitionId,
        status,
        line: status === 'played' && entry ? entry.line : null,
        number: entry?.number ?? null,
      });
    }
  }
  return out.sort((a, b) => Date.parse(b.team.game.rawStartDateTime) - Date.parse(a.team.game.rawStartDateTime));
}

export interface PlayerAverages {
  /** Games the player was on court in. */
  gp: number;
  ppg: number;
  rpg: number | null;
  apg: number | null;
  spg: number | null;
}

/** Per-game averages over the games played; null when none were. */
export function playerAverages(games: PlayerGame[]): PlayerAverages | null {
  const lines = games.flatMap((g) => (g.status === 'played' && g.line ? [g.line] : []));
  if (lines.length === 0) return null;
  const avg = (pick: (l: GameLine) => number | null): number | null => {
    const known = lines.map(pick).filter((v): v is number => v !== null);
    return known.length === 0 ? null : Math.round((known.reduce((a, b) => a + b, 0) / known.length) * 10) / 10;
  };
  return {
    gp: lines.length,
    ppg: avg((l) => l.pts) ?? 0,
    rpg: avg(gameRebounds),
    apg: avg((l) => l.ast),
    spg: avg((l) => l.stl),
  };
}

export type LineStat = 'pts' | 'reb' | 'ast' | 'stl' | 'blk' | 'tpm';

/**
 * The few numbers a game row shows: points always, then the other counting
 * stats the player actually recorded, in a fixed order, at most `max`.
 */
export function lineHighlights(line: GameLine, max = 4): { stat: LineStat; value: number }[] {
  const out: { stat: LineStat; value: number }[] = [{ stat: 'pts', value: line.pts }];
  const rest: [LineStat, number | null][] = [
    ['reb', gameRebounds(line)],
    ['ast', line.ast],
    ['stl', line.stl],
    ['blk', line.blk],
    ['tpm', line.tpm],
  ];
  for (const [stat, value] of rest) {
    if (out.length >= max) break;
    if (value !== null && value > 0) out.push({ stat, value });
  }
  return out;
}

/** The season the page is about: the one the player has played most in (a player can be listed in two leagues). */
export function mainSeason(res: PlayerGamesResponse): PlayerSeasonGames | null {
  let best: { s: PlayerSeasonGames; n: number } | null = null;
  for (const s of res.seasons) {
    const n = s.fixtures.filter((f) => res.lines[String(f.matchId)]).length;
    if (!best || n > best.n) best = { s, n };
  }
  return best?.s ?? null;
}

/** The game with the most points (on a tie, the newest). Null when no game was played. */
export function seasonBest(games: PlayerGame[]): PlayerGame | null {
  let best: PlayerGame | null = null;
  for (const g of games) {
    if (g.status !== 'played' || !g.line) continue;
    if (!best || g.line.pts > best.line!.pts) best = g;
  }
  return best;
}

export interface FormBar {
  id: string;
  /** Null for a game not played or not read. */
  pts: number | null;
  result: TeamGame['result'];
  /** The season best (first such game when tied). */
  best: boolean;
}

/** One bar per game, oldest first: the season's shape at a glance. */
export function formBars(games: PlayerGame[]): FormBar[] {
  const best = seasonBest(games);
  return [...games].reverse().map((g) => ({
    id: g.team.game.uuid,
    pts: g.status === 'played' && g.line ? g.line.pts : null,
    result: g.team.result,
    best: g === best,
  }));
}

/** Games with ten or more in two of points, rebounds, assists, steals and blocks. */
export function doubleDoubles(games: PlayerGame[]): number {
  return games.filter((g) => {
    if (g.status !== 'played' || !g.line) return false;
    const l = g.line;
    return [l.pts, gameRebounds(l), l.ast, l.stl, l.blk].filter((v) => (v ?? 0) >= 10).length >= 2;
  }).length;
}

/** The shirt number from the newest box score that has one. */
export function latestNumber(games: PlayerGame[]): string | null {
  return games.find((g) => g.number)?.number ?? null;
}

/** Wins and losses over the games the player was on court in. */
export function record(games: PlayerGame[]): { wins: number; losses: number } {
  const played = games.filter((g) => g.status === 'played');
  return { wins: played.filter((g) => g.team.result === 'W').length, losses: played.filter((g) => g.team.result === 'L').length };
}

export type HighStat = 'pts' | 'reb' | 'ast';

export interface SeasonHigh {
  stat: HighStat;
  value: number;
  game: PlayerGame;
}

/**
 * The season's highs in points, rebounds and assists, each with the game it
 * came in (on a tie, the newest: games come newest first). Stats the player
 * never scored in are left out. Strava's "best efforts", top line only.
 */
export function seasonHighs(games: PlayerGame[]): SeasonHigh[] {
  const pick: Record<HighStat, (l: GameLine) => number> = {
    pts: (l) => l.pts,
    reb: (l) => gameRebounds(l) ?? 0,
    ast: (l) => l.ast ?? 0,
  };
  const highs: SeasonHigh[] = [];
  for (const stat of ['pts', 'reb', 'ast'] as const) {
    let best: SeasonHigh | null = null;
    for (const g of games) {
      if (g.status !== 'played' || !g.line) continue;
      const value = pick[stat](g.line);
      if (value > 0 && (!best || value > best.value)) best = { stat, value, game: g };
    }
    if (best) highs.push(best);
  }
  return highs;
}

export interface RecentForm {
  /** How many of the newest played games it covers (at most `n`). */
  games: number;
  ppg: number;
  seasonPpg: number;
  /** Recent minus season, one decimal. */
  diff: number;
}

/**
 * The newest `n` games on court against the whole season, in points per game:
 * the one plain sentence under the form chart. Null until the player has more
 * games on court than the window, so the two numbers can differ.
 */
export function recentForm(games: PlayerGame[], n = 5): RecentForm | null {
  const played = games.filter((g) => g.status === 'played' && g.line);
  if (played.length <= n) return null;
  const avg = (list: PlayerGame[]) => list.reduce((s, g) => s + g.line!.pts, 0) / list.length;
  const ppg = Math.round(avg(played.slice(0, n)) * 10) / 10;
  const seasonPpg = Math.round(avg(played) * 10) / 10;
  return { games: n, ppg, seasonPpg, diff: Math.round((ppg - seasonPpg) * 10) / 10 };
}
