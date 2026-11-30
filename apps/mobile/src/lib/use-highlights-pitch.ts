/**
 * Who the player on the My highlights screen is, and how many of their plays
 * their club's games hold: the personal card above the pitch.
 *
 * Club and league data only (the App Store position: the app shows club
 * content and reads no plan tier). The player is the one they picked on the
 * desktop (`my_players`) if they did, else the roster player of the team they
 * picked for this club (or, without one, for another space) whose name is
 * their account's name. Anything missing
 * or ambiguous gives null, and the screen shows its generic pitch.
 */
import { useEffect, useState } from "react";
import { getMyPlayer } from "@scoutable/shared/lib/my-player-db";
import { getMyClubPlayCounts, listLeagueTeamRoster, type ClubPlayCounts } from "@scoutable/shared/lib/highlight-pitch-db";
import { matchRosterPlayer, rosterPlayerName } from "@scoutable/shared/lib/roster-match";
import { TINT_PALETTE, teamTint } from "@scoutable/shared/lib/watch-queue";
import { useAuth } from "@/lib/auth-context";
import { useMyTeam } from "@/lib/my-team";
import { supabase } from "@/lib/supabase";

export interface HighlightsPitchPlayer {
  personId: string;
  name: string;
  number: string | null;
  photoKey: string | null;
  teamName: string | null;
}

export interface HighlightsPitch {
  /** True once the lookup has settled (with or without a player). */
  loaded: boolean;
  /** The colour the screen wears: the player's team's (teamTint, as on their playlists and reports), else teal. */
  tint: string;
  player: HighlightsPitchPlayer | null;
  counts: ClubPlayCounts | null;
}

type Lookup = Omit<HighlightsPitch, "tint">;

const EMPTY: Lookup = { loaded: false, player: null, counts: null };
const NO_TEAM_TINT = TINT_PALETTE[7];

export function useHighlightsPitch(): HighlightsPitch {
  const { profile, activeOrgId, activeOrgIsPersonal } = useAuth();
  const { choices, loaded: teamsLoaded } = useMyTeam();
  const clubId = activeOrgId && !activeOrgIsPersonal ? activeOrgId : null;
  // The team they picked for this club, else the one they picked anywhere else (often their personal space, from
  // the desktop): either way it's their own answer about the real team they play for.
  const team = clubId
    ? (choices.find((c) => c.orgId === clubId)?.team ?? choices.find((c) => c.team)?.team ?? null)
    : null;
  const fullName = profile?.fullName ?? null;
  const [state, setState] = useState<{ key: string; pitch: Lookup } | null>(null);
  const key = `${clubId}|${team?.id ?? ""}|${fullName ?? ""}`;

  useEffect(() => {
    if (!teamsLoaded) return;
    let cancelled = false;
    (async (): Promise<Lookup> => {
      if (!clubId) return { loaded: true, player: null, counts: null };
      const [mine, roster] = await Promise.all([
        getMyPlayer(supabase),
        team ? listLeagueTeamRoster(supabase, team.id) : Promise.resolve([]),
      ]);
      const onRoster = mine ? roster.find((r) => r.personId === mine.personId) : matchRosterPlayer(fullName, roster);
      const player: HighlightsPitchPlayer | null = onRoster
        ? { personId: onRoster.personId, name: rosterPlayerName(onRoster), number: onRoster.shirtNumber, photoKey: onRoster.photoKey, teamName: team?.name ?? null }
        : mine
          ? { personId: mine.personId, name: mine.name, number: mine.number, photoKey: null, teamName: team?.name ?? null }
          : null;
      const counts = player ? await getMyClubPlayCounts(supabase, clubId, player.personId) : null;
      return { loaded: true, player, counts };
    })()
      .catch((e) => {
        console.error("[highlights] pitch lookup failed:", e);
        return { loaded: true, player: null, counts: null };
      })
      .then((pitch) => {
        if (!cancelled) setState({ key, pitch });
      });
    return () => {
      cancelled = true;
    };
    // `key` covers clubId, the team and the name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, teamsLoaded]);

  const tint = team ? teamTint(team.name) : NO_TEAM_TINT;
  return { ...(state?.key === key ? state.pitch : EMPTY), tint };
}
