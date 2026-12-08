/**
 * The league's rosters (league_player_teams, migration 20261119100000): who
 * played for which team in a season. Written only by the `genius` function's
 * roster sync; signed-in users read it. Isomorphic: callers pass their client.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface RosterMember {
  /** The source's person id (a Genius personId), as the season page keys players. */
  personId: string;
  shirtNumber: string | null;
}

/** A team's roster for the season its id belongs to. Throws on a failed read. */
export async function listTeamRoster(supabase: SupabaseClient, sourceTeamId: string, source = "genius"): Promise<RosterMember[]> {
  const { data, error } = await supabase
    .from("league_player_teams")
    .select("source_person_id, shirt_number")
    .eq("source", source)
    .eq("source_team_id", sourceTeamId);
  if (error) throw new Error(`Failed to load the team's roster: ${error.message}`);
  return ((data ?? []) as { source_person_id: string; shirt_number: string | null }[]).map((r) => ({
    personId: r.source_person_id,
    shirtNumber: r.shirt_number,
  }));
}

/** A player in this season's league catalogue, with the team they're listed on. */
export interface CatalogPlayer {
  personId: string;
  firstName: string;
  familyName: string;
  shirtNumber: string | null;
  photoKey: string | null;
  /** Scoutable's stable team id (league_teams.id), when the roster row is linked. */
  leagueTeamId: string | null;
  teamName: string;
  leagueName: string;
}

const PAGE = 1000;

/** Every row of a select, page by page (PostgREST caps a response at 1,000 rows). */
async function readAll<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}

/**
 * The newest season's players of every league, one entry per player and team
 * (a player who changed teams is listed under each). Only the columns
 * signed-in users are granted. Throws on a failed read.
 */
export async function listCatalogPlayers(supabase: SupabaseClient, source = "genius"): Promise<CatalogPlayer[]> {
  type Link = { source_person_id: string; league_team_id: string | null; league_id: string; season_id: string; shirt_number: string | null };
  type Person = { source_person_id: string; first_name: string; family_name: string; default_shirt_number: string | null; photo_key: string | null };
  type Team = { id: string; name: string; league_name: string };
  const [links, people, teams] = await Promise.all([
    readAll<Link>((a, b) =>
      supabase.from("league_player_teams").select("source_person_id, league_team_id, league_id, season_id, shirt_number").eq("source", source).order("source_person_id").range(a, b),
    ),
    readAll<Person>((a, b) =>
      supabase.from("league_players").select("source_person_id, first_name, family_name, default_shirt_number, photo_key").eq("source", source).order("source_person_id").range(a, b),
    ),
    readAll<Team>((a, b) => supabase.from("league_teams").select("id, name, league_name").order("id").range(a, b)),
  ]);
  const newest = new Map<string, string>();
  for (const l of links) if (l.season_id > (newest.get(l.league_id) ?? "")) newest.set(l.league_id, l.season_id);
  const byId = new Map(people.map((p) => [p.source_person_id, p]));
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const out: CatalogPlayer[] = [];
  for (const l of links) {
    if (l.season_id !== newest.get(l.league_id)) continue;
    const p = byId.get(l.source_person_id);
    if (!p) continue;
    const team = l.league_team_id ? teamById.get(l.league_team_id) : undefined;
    out.push({
      personId: p.source_person_id,
      firstName: p.first_name,
      familyName: p.family_name,
      shirtNumber: l.shirt_number ?? p.default_shirt_number,
      photoKey: p.photo_key,
      leagueTeamId: l.league_team_id,
      teamName: team?.name ?? "",
      leagueName: team?.league_name ?? "",
    });
  }
  return out;
}
