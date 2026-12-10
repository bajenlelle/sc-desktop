/**
 * A game's teams' crests, from the league catalogue (league_teams, whose
 * crests come from Genius). A game knows its teams only by the names it was
 * imported with, so a crest is found by name: first a team of the game's
 * league with that name (sameTeam: "KFUM Blackebergs IK" is "Blackeberg
 * Basket"), else a team of any league with it, as long as every such team
 * wears the same crest. Never a guess between two crests.
 */
import type { LeagueTeam } from "../types/league-team";
import { sameTeam } from "./cloud-games";

type CatalogTeam = Pick<LeagueTeam, "name" | "clubName" | "leagueId" | "logoUrl">;

/** The one crest the teams share, or null when they have none or disagree. */
function shared(teams: readonly CatalogTeam[]): string | null {
  const urls = new Set(teams.map((t) => t.logoUrl).filter((u): u is string => !!u));
  return urls.size === 1 ? [...urls][0] : null;
}

export function crestFor(teamName: string, leagueId: string | null | undefined, catalog: readonly CatalogTeam[] | null | undefined): string | null {
  if (!catalog || !teamName) return null;
  const named = catalog.filter((t) => sameTeam(t.name, teamName));
  if (leagueId) {
    const inLeague = shared(named.filter((t) => t.leagueId === leagueId));
    if (inLeague) return inLeague;
  }
  return shared(named);
}

/**
 * A lookup that remembers its answers: a library asks for the same teams many
 * times over.
 */
export function crestLookup(catalog: readonly CatalogTeam[] | null | undefined): (teamName: string, leagueId?: string | null) => string | null {
  const memo = new Map<string, string | null>();
  return (teamName, leagueId) => {
    const key = `${leagueId ?? ""}\n${teamName}`;
    if (!memo.has(key)) memo.set(key, crestFor(teamName, leagueId, catalog));
    return memo.get(key) ?? null;
  };
}
