/**
 * Reads behind the mobile My highlights screen's personal card: the roster of
 * the team a player picked (league_player_teams + the public columns of
 * league_players) with its league and season, for the player's season stats
 * (genius-client's getGeniusPlayerSeason). `getMyClubPlayCounts` (the counts
 * over the club's games, 20261201200000) is no longer shown. League data
 * only: nothing from a personal space, no plan tier. Isomorphic: callers pass
 * their client.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { reportDbError } from "./report";
import type { RosterPlayer } from "./roster-match";

export interface ClubPlayCounts {
  /** Made baskets + steals + blocks; a steal that became the player's own basket is one play. */
  plays: number;
  games: number;
  baskets: number;
  steals: number;
  blocks: number;
}

/** PostgREST's and Postgres's "no such function": a database the migration hasn't reached. */
const MISSING_FUNCTION = new Set(["PGRST202", "42883"]);

export interface LeagueTeamRoster {
  /** The league and season the roster is from (the newest the team has), for its season stats. */
  leagueId: string | null;
  seasonId: string | null;
  players: RosterPlayer[];
}

const NO_ROSTER: LeagueTeamRoster = { leagueId: null, seasonId: null, players: [] };

/**
 * The newest season's roster of a league team (Scoutable's stable team id), with names, numbers and photo keys.
 * A failed read reports and returns an empty roster: the screen then shows its generic pitch.
 */
export async function listLeagueTeamRoster(supabase: SupabaseClient, leagueTeamId: string): Promise<LeagueTeamRoster> {
  const { data: links, error } = await supabase
    .from("league_player_teams")
    .select("source_person_id, league_id, season_id, shirt_number")
    .eq("source", "genius")
    .eq("league_team_id", leagueTeamId);
  if (error) {
    reportDbError("listLeagueTeamRoster", error);
    return NO_ROSTER;
  }
  const rows = (links ?? []) as { source_person_id: string; league_id: string; season_id: string; shirt_number: string | null }[];
  if (rows.length === 0) return NO_ROSTER;
  const newest = rows.reduce((a, r) => (r.season_id > a.season_id ? r : a), rows[0]);
  const numbers = new Map(rows.filter((r) => r.season_id === newest.season_id).map((r) => [r.source_person_id, r.shirt_number]));

  // Only the columns signed-in users are granted (20261119100000); `*` is refused.
  const { data: people, error: peopleErr } = await supabase
    .from("league_players")
    .select("source_person_id, first_name, family_name, default_shirt_number, photo_key")
    .eq("source", "genius")
    .in("source_person_id", [...numbers.keys()]);
  if (peopleErr) {
    reportDbError("listLeagueTeamRoster", peopleErr);
    return NO_ROSTER;
  }
  type Person = { source_person_id: string; first_name: string; family_name: string; default_shirt_number: string | null; photo_key: string | null };
  return {
    leagueId: newest.league_id,
    seasonId: newest.season_id,
    players: ((people ?? []) as Person[]).map((p) => ({
      personId: p.source_person_id,
      firstName: p.first_name,
      familyName: p.family_name,
      shirtNumber: numbers.get(p.source_person_id) ?? p.default_shirt_number,
      photoKey: p.photo_key,
    })),
  };
}

/**
 * A league player's play counts over the club's games, or null when they can't be read (not a member, or a database
 * without the function yet). Only reported when the failure is unexpected.
 */
export async function getMyClubPlayCounts(supabase: SupabaseClient, orgId: string, personId: string): Promise<ClubPlayCounts | null> {
  const { data, error } = await supabase.rpc("my_club_play_counts", { p_org_id: orgId, p_person_id: personId });
  if (error) {
    if (!MISSING_FUNCTION.has(error.code)) reportDbError("getMyClubPlayCounts", error);
    return null;
  }
  const row = (Array.isArray(data) ? data[0] : data) as ClubPlayCounts | undefined;
  if (!row) return null;
  return {
    plays: Number(row.plays) || 0,
    games: Number(row.games) || 0,
    baskets: Number(row.baskets) || 0,
    steals: Number(row.steals) || 0,
    blocks: Number(row.blocks) || 0,
  };
}
