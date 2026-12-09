/**
 * Which league player the signed-in player is, looked up once per session and
 * shared by My highlights and the watch screen's nudge.
 *
 * League data only (the App Store position: the app shows club and league
 * content and reads no plan tier). The player is the one they picked on the
 * desktop (`my_players`) if they did, else the roster player of the team they
 * picked for this club (or, without one, for another space) whose name is
 * their account's name (matchRosterPlayer: one unambiguous hit or nothing).
 */
import { useEffect, useState } from "react";
import { getMyPlayer } from "@scoutable/shared/lib/my-player-db";
import { listLeagueTeamRoster } from "@scoutable/shared/lib/highlight-pitch-db";
import { matchRosterPlayer, rosterPlayerName } from "@scoutable/shared/lib/roster-match";
import { TINT_PALETTE, teamTint } from "@scoutable/shared/lib/watch-queue";
import { useAuth } from "@/lib/auth-context";
import { useMyTeam } from "@/lib/my-team";
import { supabase } from "@/lib/supabase";

export interface MyLeaguePlayer {
  personId: string;
  name: string;
  number: string | null;
  photoKey: string | null;
  teamName: string | null;
  /** The roster's league and season, for the season stats; null when the team isn't known. */
  leagueId: string | null;
  seasonId: string | null;
}

export interface MyLeaguePlayerState {
  /** True once the lookup has settled (with or without a player). */
  loaded: boolean;
  player: MyLeaguePlayer | null;
  /** The player's team colour (teamTint, as on their playlists and reports), else teal. */
  tint: string;
}

const NO_TEAM_TINT = TINT_PALETTE[7];

/** One lookup per account, club, team and name per session; every screen that asks shares it. */
const lookups = new Map<string, Promise<MyLeaguePlayer | null>>();
const listeners = new Set<() => void>();

/** After the player says who they are (the Me tab's claim): every screen looks again. */
export function forgetMyLeaguePlayer() {
  lookups.clear();
  for (const l of listeners) l();
}

export function useMyLeaguePlayer(): MyLeaguePlayerState {
  const { user, profile, activeOrgId, activeOrgIsPersonal } = useAuth();
  const { choices, loaded: teamsLoaded } = useMyTeam();
  const clubId = activeOrgId && !activeOrgIsPersonal ? activeOrgId : null;
  // The team they picked for this club, else the one they picked anywhere else (often their personal space, from
  // the desktop): either way it's their own answer about the real team they play for.
  const team = clubId ? (choices.find((c) => c.orgId === clubId)?.team ?? choices.find((c) => c.team)?.team ?? null) : null;
  const fullName = profile?.fullName ?? null;
  const key = `${user?.id ?? ""}|${clubId}|${team?.id ?? ""}|${fullName ?? ""}`;
  const [state, setState] = useState<{ key: string; player: MyLeaguePlayer | null } | null>(null);
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const bump = () => setGeneration((g) => g + 1);
    listeners.add(bump);
    return () => {
      listeners.delete(bump);
    };
  }, []);

  useEffect(() => {
    if (!teamsLoaded || !user) return;
    let cancelled = false;
    let lookup = lookups.get(key);
    if (!lookup) {
      lookup = (async (): Promise<MyLeaguePlayer | null> => {
        if (!clubId) return null;
        const [mine, roster] = await Promise.all([
          getMyPlayer(supabase),
          team ? listLeagueTeamRoster(supabase, team.id) : Promise.resolve({ leagueId: null, seasonId: null, players: [] }),
        ]);
        const onRoster = mine ? roster.players.find((r) => r.personId === mine.personId) : matchRosterPlayer(fullName, roster.players);
        const season = { leagueId: roster.leagueId, seasonId: roster.seasonId };
        if (onRoster) {
          return { personId: onRoster.personId, name: rosterPlayerName(onRoster), number: onRoster.shirtNumber, photoKey: onRoster.photoKey, teamName: team?.name ?? null, ...season };
        }
        if (mine) return { personId: mine.personId, name: mine.name, number: mine.number, photoKey: null, teamName: team?.name ?? null, leagueId: null, seasonId: null };
        return null;
      })().catch((e) => {
        console.error("[my-league-player] lookup failed:", e);
        lookups.delete(key);
        return null;
      });
      lookups.set(key, lookup);
    }
    lookup.then((player) => {
      if (!cancelled) setState({ key, player });
    });
    return () => {
      cancelled = true;
    };
    // `key` covers the user, club, team and name; `generation` a claim made since.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, teamsLoaded, generation]);

  const settled = state?.key === key;
  return { loaded: settled, player: settled ? state.player : null, tint: team ? teamTint(team.name) : NO_TEAM_TINT };
}
