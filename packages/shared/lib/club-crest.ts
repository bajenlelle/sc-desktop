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
