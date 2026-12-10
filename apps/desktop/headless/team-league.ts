/**
 * A made-up league for the Teams specs (P-teams): six teams, Alfa to Zeta,
 * standing 1st to 6th, each with six regular-season games played and one game
 * still to play (Alfa at Beta, a week from now). Every number is alike except
 * that Alfa takes 45 of its 65 shots from three, so it has exactly one key.
 * Match ids start at 9,000,001, so nothing real is ever asked for.
 */
import type { GeniusAction, GeniusFixture } from "@scoutable/shared/lib/genius";
import type { GeniusMatchData } from "@scoutable/shared/lib/genius-client";
import type { SeasonGame, SeasonPayload, SeasonStanding, TeamGame } from "@scoutable/shared/lib/season-payload";

export const TEAM_NAMES = ["Alfa", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"];

export interface MadeUpLeague {
  season: SeasonPayload;
  fixtures: GeniusFixture[];
}

function row(teamId: number): TeamGame {
  return {
    teamId, pts: 80, ptsAgainst: 80, fgm: 30, fga: 65, tpm: 8, tpa: teamId === 1 ? 45 : 20, ftm: 12, fta: 16, oreb: 10, dreb: 25,
    orebTeam: 1, drebTeam: 1, orebDeadball: 0, drebDeadball: 0, tov: 12, tovTeam: 1,
    paint: 30, secondChance: 10, fastBreak: 8, offTurnovers: 12, bench: 20,
  };
}

/** "YYYY-MM-DD HH:MM:SS", bare UTC as Genius writes it. */
const geniusTime = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

/** The circle method's five rounds for six teams, then the first again: six games each. */
function rounds(): [number, number][][] {
  const ids = [1, 2, 3, 4, 5, 6];
  const out: [number, number][][] = [];
  for (let r = 0; r < 5; r++) {
    const order = [ids[0], ...ids.slice(1).map((_, i) => ids[1 + ((i + r) % 5)])];
    out.push([0, 1, 2].map((i) => [order[i], order[5 - i]] as [number, number]));
  }
  return [...out, out[0]];
}

export function madeUpLeague(opts: { groups?: Record<string, number[]>; gamesEach?: number; libraryGame?: number } = {}): MadeUpLeague {
  const groupOf = (teamId: number): { pool: number; name: string } => {
    if (!opts.groups) return { pool: 1, name: "Made-up League" };
    const names = Object.keys(opts.groups);
    const i = names.findIndex((n) => opts.groups![n].includes(teamId));
    return { pool: i + 1, name: names[i] };
  };

  const games: SeasonGame[] = [];
  const fixtures: GeniusFixture[] = [];
  let matchId = 9_000_001;
  const played = rounds().slice(0, opts.gamesEach ?? 6);
  played.forEach((pairs, r) => {
    for (const [home, away] of pairs) {
      const id = opts.libraryGame && home === 1 && r === 0 ? opts.libraryGame : matchId++;
      games.push({ matchId: id, matchType: "REGULAR", homeTeamId: home, awayTeamId: away, home: row(home), away: row(away) });
      const at = new Date(Date.UTC(2026, 9, 1 + 7 * r, 17));
      fixtures.push(fixture(id, home, away, at, "COMPLETE", ["82", "78"], groupOf(home)));
    }
  });
  const ahead = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const upcoming = matchId++;
  games.push({ matchId: upcoming, matchType: "REGULAR", homeTeamId: 2, awayTeamId: 1 });
  fixtures.push(fixture(upcoming, 2, 1, ahead, "SCHEDULED", ["", ""], groupOf(2)));

  const standings: SeasonStanding[] = TEAM_NAMES.map((_, i) => ({
    teamId: i + 1,
    position: opts.groups ? opts.groups[groupOf(i + 1).name].indexOf(i + 1) + 1 : i + 1,
    poolNumber: groupOf(i + 1).pool,
    matchType: "REGULAR",
    played: played.length,
    won: played.length - i,
    lost: i,
    last5: "WLWLW",
    streak: "1",
  }));

  return { season: { games, standings, fetchedAt: new Date().toISOString() }, fixtures };
}

function fixture(
  matchId: number,
  home: number,
  away: number,
  at: Date,
  matchStatus: string,
  scores: [string, string],
  group: { pool: number; name: string },
): GeniusFixture {
  return {
    matchId,
    matchTimeUTC: geniusTime(at),
    matchStatus,
    matchType: "REGULAR",
    statsSource: matchStatus === "COMPLETE" ? "FIBA.LiveStats" : "",
    venueName: "",
    phaseName: group.name,
    poolNumber: group.pool,
    competitors: [
      { teamId: home, teamName: TEAM_NAMES[home - 1], scoreString: scores[0], isHomeCompetitor: 1, logoUrl: "" },
      { teamId: away, teamName: TEAM_NAMES[away - 1], scoreString: scores[1], isHomeCompetitor: 0, logoUrl: "" },
    ],
  };
}

/** The made-up players' family names, by the last digit of their id (team × 100 + 1 to 8). */
const FAMILY = ["", "Lind", "Berg", "Ek", "Al", "Nyström", "Ros", "Holm", "Sund"];

/**
 * A made-up game's play-by-play with both fives on every play, for the Teams
 * lineups: in each quarter the starters (1–5) play the first five minutes,
 * a second five (1, 2, 3, 6, 7) the next two and a closing five (1, 2, 3,
 * 4, 8) the last three. A team shoots every minute, the other half a minute
 * later; odd teams' starters and even teams' other fives make two of three,
 * the rest one of two, so games stay close. Null for a game not played.
 */
export function madeUpMatch(league: MadeUpLeague, matchId: number): GeniusMatchData | null {
  const f = league.fixtures.find((x) => x.matchId === matchId);
  if (!f || f.matchStatus !== "COMPLETE") return null;
  const [home, away] = [f.competitors[0].teamId, f.competitors[1].teamId];
  const five = (team: number, second: number) => {
    const ids = second > 300 ? [1, 2, 3, 4, 5] : second > 180 ? [1, 2, 3, 6, 7] : [1, 2, 3, 4, 8];
    return ids.map((n) => team * 100 + n);
  };
  const actions: GeniusAction[] = [];
  const score = { [home]: 0, [away]: 0 };
  const shots = { [home]: 0, [away]: 0 };
  let n = 1;
  for (let period = 1; period <= 4; period++) {
    for (let left = 600; left > 0; left -= 30) {
      const team = left % 60 === 0 ? home : away;
      const shooters = five(team, left);
      const starters = shooters.includes(team * 100 + 5);
      const k = ++shots[team];
      // Odd teams' starters shoot better, even teams' benches: fives differ, games stay close.
      const better = (team % 2 === 1) === starters;
      const made = better ? k % 3 !== 0 : k % 2 === 0;
      if (made) score[team] += 2;
      const person = shooters[n % 5];
      actions.push({
        actionNumber: n++,
        actionType: "2pt",
        subType: "jumpshot",
        period,
        periodType: "REGULAR",
        clock: `${String(Math.floor((left - 1) / 60)).padStart(2, "0")}:${String((left - 1) % 60).padStart(2, "0")}:00`,
        shotClock: "",
        timeActual: geniusTime(new Date(Date.UTC(2026, 9, 1, 17, period * 12, 600 - left))),
        success: made ? 1 : 0,
        personId: person,
        shirtNumber: String(person % 100),
        firstName: "",
        familyName: FAMILY[person % 100],
        teamId: team,
        teamName: TEAM_NAMES[team - 1],
        qualifiers: "",
        previousAction: 0,
        x: 0,
        y: 0,
        area: "",
        playersTeam1: five(home, left).join(";"),
        playersTeam2: five(away, left).join(";"),
        score1: String(score[home]),
        score2: String(score[away]),
      });
    }
  }
  const players = [home, away].flatMap((team) =>
    [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ personId: team * 100 + i, firstName: "", familyName: FAMILY[i], shirtNumber: String(i), teamId: team, isPlayer: 1 })),
  );
  return { fixture: f, actions, players, pbpStatus: "ok" };
}
