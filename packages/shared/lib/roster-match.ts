/**
 * Which roster player a signed-in account most likely is, from the account's
 * full name (profiles.full_name) and the roster of the team the user picked
 * for their club (space_team_choices → league_player_teams → league_players).
 * Used by the mobile My highlights screen to greet the player as themselves.
 *
 * Deliberately cautious: a single unambiguous hit or nothing. A wrong guess
 * shows a stranger's photo and plays, which is worse than the generic screen.
 * Pure, so it is tested here.
 */
import { foldForSearch } from './league-teams';

export interface RosterPlayer {
  /** The league feed's personId (`league_players.source_person_id`). */
  personId: string;
  firstName: string;
  familyName: string;
  shirtNumber: string | null;
  /** `league_players.photo_key`, the S1 photo, or null. */
  photoKey: string | null;
}

function words(text: string): string[] {
  return foldForSearch(text.replace(/[-.]/g, ' ')).split(' ').filter(Boolean);
}

function unique(hits: RosterPlayer[]): RosterPlayer | null {
  const ids = new Set(hits.map((p) => p.personId));
  return ids.size === 1 ? hits[0] : null;
}

/**
 * The roster player whose name is the account's name, or null when none or
 * more than one could be. Accents, case and hyphens don't matter. Tries the
 * whole name first ("Alex Berg" = Alex Berg), then a first name plus some of
 * the family names, so "Alex Berg" finds "Alex Lind Berg" and "Alex Lind
 * Berg" finds "Alex Berg"; a name of one word never matches.
 */
export function matchRosterPlayer(fullName: string | null | undefined, roster: readonly RosterPlayer[]): RosterPlayer | null {
  const name = words(fullName ?? '');
  if (name.length < 2) return null;
  const whole = name.join(' ');

  const exact = roster.filter((p) => words(`${p.firstName} ${p.familyName}`).join(' ') === whole);
  if (exact.length > 0) return unique(exact);

  const [first, ...rest] = name;
  const loose = roster.filter((p) => {
    const given = words(p.firstName);
    const family = words(p.familyName);
    if (given[0] !== first || family.length === 0) return false;
    const all = new Set([...given, ...family]);
    const restInPlayer = rest.every((w) => all.has(w));
    const familyInRest = family.every((w) => rest.includes(w));
    const shareFamily = family.some((w) => rest.includes(w));
    return shareFamily && (restInPlayer || familyInRest);
  });
  return unique(loose);
}

/** "Alex Berg", for a card. */
export function rosterPlayerName(p: Pick<RosterPlayer, 'firstName' | 'familyName'>): string {
  return `${p.firstName} ${p.familyName}`.replace(/\s+/g, ' ').trim();
}

/**
 * Players whose name, team or shirt number contain every word of the query
 * ("#7" and "7" both find number 7). Accents and case don't matter. Nothing
 * for a single letter, so the list never shows the whole league.
 */
export function searchPlayers<P extends Pick<RosterPlayer, 'firstName' | 'familyName' | 'shirtNumber'> & { teamName?: string }>(
  players: readonly P[],
  query: string,
): P[] {
  const terms = words(query.replace(/#/g, ' '));
  const joined = terms.join('');
  if (joined.length < 2 && !/^\d$/.test(joined)) return [];
  return players.filter((p) => {
    const name = words(`${p.firstName} ${p.familyName} ${p.teamName ?? ''}`);
    return terms.every((t) => (/^\d+$/.test(t) ? p.shirtNumber === t : name.some((w) => w.startsWith(t))));
  });
}
