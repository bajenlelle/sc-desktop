/**
 * The crest a club space shows: its own logo when it has one, else the crest
 * of a league team that is the club's. The catalogue (`league_teams`) knows
 * crests; spaces only know their name, which members typed. Matched in order:
 * the team a member picked for this space ("Your team"), the teams other
 * members of the space picked, then a team or club whose name is the
 * space's name. A name match counts only when every team it finds wears the
 * same crest, so "Basket" alone never borrows a stranger's logo.
 */
import type { LeagueTeam } from '../types/league-team';

type CrestTeam = Pick<LeagueTeam, 'name' | 'clubName' | 'logoUrl'>;

/** Words every club name has in some form; a match on them alone means nothing. */
const GENERIC = new Set([
  'basket', 'basketball', 'basketboll', 'basketklubb', 'basketbollklubb', 'basketbollsklubb',
  'klubb', 'förening', 'bk', 'bbk', 'bc', 'bf', 'if', 'ik', 'sk', 'ff', 'idrottsförening', 'idrottsklubb',
  'herr', 'dam', 'herrar', 'damer', 'ungdom',
]);

function words(name: string): string[] {
  return name
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/** "Sollentuna Basketklubb" → "sollentuna basketklubb". */
export function normalizeClubName(name: string): string {
  return words(name).join(' ');
}

/** "Sollentuna Basketklubb" → "sollentuna": the name without the words every club shares. */
export function clubNameCore(name: string): string {
  return words(name).filter((w) => !GENERIC.has(w)).join(' ');
}

/** The one crest the teams share, or null when they have none or disagree. */
function sharedCrest(teams: CrestTeam[]): string | null {
  const urls = new Set(teams.map((t) => t.logoUrl).filter((u): u is string => !!u));
  return urls.size === 1 ? [...urls][0] : null;
}

export function findClubCrest(
  club: { name: string; logoUrl: string | null },
  opts: {
    /** The team the reader picked for this space, if any. */
    chosen?: CrestTeam | null;
    /** Teams other members of the space picked. */
    suggested?: CrestTeam[];
    /** The league catalogue. */
    catalog?: CrestTeam[] | null;
  } = {},
): string | null {
  if (club.logoUrl) return club.logoUrl;
  if (opts.chosen?.logoUrl) return opts.chosen.logoUrl;
  const fromSuggested = sharedCrest(opts.suggested ?? []);
  if (fromSuggested) return fromSuggested;

  const catalog = opts.catalog ?? [];
  if (catalog.length === 0) return null;
  const full = normalizeClubName(club.name);
  if (!full) return null;
  const exact = catalog.filter(
    (t) => normalizeClubName(t.name) === full || (t.clubName != null && normalizeClubName(t.clubName) === full),
  );
  const fromExact = sharedCrest(exact);
  if (fromExact) return fromExact;

  const core = clubNameCore(club.name);
  // Too short to tell clubs apart ("ab", "kfum" is fine at four).
  if (core.length < 4) return null;
  const byCore = catalog.filter(
    (t) => clubNameCore(t.name) === core || (t.clubName != null && clubNameCore(t.clubName) === core),
  );
  return sharedCrest(byCore);
}

// ---------------------------------------------------------------------------
// Choosing a club's logo (platform admin): the crests to offer, best first.
// ---------------------------------------------------------------------------

type CandidateTeam = Pick<LeagueTeam, 'name' | 'clubName' | 'leagueName' | 'logoUrl'>;

/** A team a club's members picked as "Your team", and how many picked it. */
export interface PickedTeam extends CandidateTeam {
  picks: number;
}

/** One crest to offer: a logo with the club and leagues that wear it. */
export interface CrestCandidate {
  /** The club the crest belongs to (one per club, whatever its teams' URLs). */
  key: string;
  url: string;
  /** "Sollentuna Basketklubb", else the first team's name. */
  label: string;
  /** Leagues of the teams wearing it, e.g. ["Superettan Herr", "Basketettan Dam"]. */
  leagues: string[];
  /** Why it is offered: members picked it, its name matches, or a search found it. */
  source: 'members' | 'name' | 'search';
  /** Members who picked a team wearing it (source 'members'). */
  picks: number;
}

/**
 * Which club a team's crest belongs to. The league gives every team its own
 * crest URL, even when a club's teams wear the same picture (Södertälje's four
 * teams have four URLs), so crests are told apart by club, and by URL only for
 * a team without one.
 */
function crestKey(team: CandidateTeam): string {
  return team.clubName ? `club:${normalizeClubName(team.clubName)}` : `url:${team.logoUrl}`;
}

function addTo(list: CrestCandidate[], team: CandidateTeam, source: CrestCandidate['source'], picks = 0): void {
  if (!team.logoUrl) return;
  const key = crestKey(team);
  const found = list.find((c) => c.key === key);
  if (found) {
    if (team.leagueName && !found.leagues.includes(team.leagueName)) found.leagues.push(team.leagueName);
    found.picks += picks;
    return;
  }
  list.push({
    key,
    url: team.logoUrl,
    label: team.clubName ?? team.name,
    leagues: team.leagueName ? [team.leagueName] : [],
    source,
    picks,
  });
}

/** The one club the teams belong to (by crestKey), or null when none or several. */
function oneClub(teams: readonly CandidateTeam[]): string | null {
  const keys = new Set(teams.filter((t) => t.logoUrl).map(crestKey));
  return keys.size === 1 ? [...keys][0]! : null;
}

function nameMatches(name: string, catalog: readonly CandidateTeam[]): { exact: CandidateTeam[]; core: CandidateTeam[] } {
  const full = normalizeClubName(name);
  const core = clubNameCore(name);
  if (!full) return { exact: [], core: [] };
  const exact = catalog.filter(
    (t) => normalizeClubName(t.name) === full || (t.clubName != null && normalizeClubName(t.clubName) === full),
  );
  const byCore =
    core.length < 4
      ? []
      : catalog.filter((t) => clubNameCore(t.name) === core || (t.clubName != null && clubNameCore(t.clubName) === core));
  return { exact, core: byCore };
}

/**
 * The crests a club could wear, best first: the teams its members picked
 * (most picks first), then teams or clubs with the club's name, then with its
 * name minus the words every club shares. `confident` is set only when the
 * strongest source points at exactly one crest, the same rule as
 * `findClubCrest` (and members' picks need two members or the name's
 * agreement): a guess between two crests is never made for anyone.
 */
export function clubCrestCandidates(
  name: string,
  opts: { picked?: readonly PickedTeam[]; catalog?: readonly CandidateTeam[] | null } = {},
): { candidates: CrestCandidate[]; confident: string | null } {
  const candidates: CrestCandidate[] = [];
  const picked = [...(opts.picked ?? [])].filter((t) => t.logoUrl).sort((a, b) => b.picks - a.picks);
  for (const t of picked) addTo(candidates, t, 'members', t.picks);

  const { exact, core } = nameMatches(name, opts.catalog ?? []);
  for (const t of exact) addTo(candidates, t, 'name');
  for (const t of core) addTo(candidates, t, 'name');

  let key: string | null;
  if (picked.length > 0) {
    // One club among the picks decides, when more than one member picked it
    // or the club's name agrees: a single member's pick alone could be a
    // player's other club.
    const only = oneClub(picked);
    const picks = picked.reduce((n, t) => n + t.picks, 0);
    const named = only != null && [...exact, ...core].some((t) => crestKey(t) === only);
    key = only && (picks >= 2 || named) ? only : null;
  } else {
    key = exact.length > 0 ? oneClub(exact) : oneClub(core);
  }
  const confident = key ? (candidates.find((c) => c.key === key)?.url ?? null) : null;
  return { candidates, confident };
}

/**
 * Crests in the catalogue whose team or club name contains every word of the
 * query, one per crest, at most `limit`. For the logo picker's search field.
 */
export function searchClubCrests(query: string, catalog: readonly CandidateTeam[] | null | undefined, limit = 30): CrestCandidate[] {
  const q = words(query);
  if (q.length === 0 || !catalog) return [];
  const hits: CrestCandidate[] = [];
  for (const t of catalog) {
    if (!t.logoUrl) continue;
    const hay = `${normalizeClubName(t.name)} ${t.clubName ? normalizeClubName(t.clubName) : ''}`;
    if (!q.every((w) => hay.includes(w))) continue;
    addTo(hits, t, 'search');
    if (hits.length >= limit) break;
  }
  return hits;
}
