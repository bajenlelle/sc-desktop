/**
 * The Me tab's data, the web's /my-games on the phone: who the player is
 * (`my_players`, the same row the web and the desktop write), their team's
 * roster to pick themselves from when they haven't said yet, and once they
 * have, their season game by game from the league feed (the genius
 * function's `player_games`, no import allowance) with their league portrait.
 *
 * League data only, as the App Store position needs: no plan tier, nothing
 * that unlocks or links anywhere.
 */
import { useCallback, useEffect, useState } from "react";
import { getMyPlayer, setMyPlayer, type MyPlayer } from "@scoutable/shared/lib/my-player-db";
import { listLeagueTeamRoster } from "@scoutable/shared/lib/highlight-pitch-db";
import { matchRosterPlayer, rosterPlayerName, type RosterPlayer } from "@scoutable/shared/lib/roster-match";
import { getGeniusPlayerGames } from "@scoutable/shared/lib/genius-client";
import { fetchPlayerPhotos, MEDIA_BASE, playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import type { PlayerGamesResponse } from "@scoutable/shared/lib/player-games";
import type { LeagueTeam } from "@scoutable/shared/types/league-team";
import { useAuth } from "@/lib/auth-context";
import { useMyTeam } from "@/lib/my-team";
import { forgetMyLeaguePlayer } from "@/lib/use-my-league-player";
import { supabase } from "@/lib/supabase";

export type MePhase =
  /** Still finding out who they are. */
  | { kind: "loading" }
  /** Not said yet: pick yourself from the roster (empty when the team isn't known). */
  | { kind: "claim"; team: LeagueTeam | null; roster: RosterPlayer[]; guess: RosterPlayer | null }
  /** Said: their season (null while it loads, "failed" when the feed didn't answer). */
  | { kind: "ready"; player: MyPlayer; photoUrl: string | null; data: PlayerGamesResponse | null | "failed" };

export function useMyPlayerGames(): {
  phase: MePhase;
  claim: (p: RosterPlayer) => Promise<void>;
  retry: () => void;
} {
  const { user, profile, activeOrgId, activeOrgIsPersonal } = useAuth();
  const { choices, loaded: teamsLoaded } = useMyTeam();
  const clubId = activeOrgId && !activeOrgIsPersonal ? activeOrgId : null;
  const team = (clubId ? choices.find((c) => c.orgId === clubId)?.team : null) ?? choices.find((c) => c.team)?.team ?? null;
  const fullName = profile?.fullName ?? null;
  const [phase, setPhase] = useState<MePhase>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!user || !teamsLoaded) return;
    let cancelled = false;
    (async () => {
      const [mine, roster] = await Promise.all([
        getMyPlayer(supabase),
        team ? listLeagueTeamRoster(supabase, team.id) : Promise.resolve({ leagueId: null, seasonId: null, players: [] as RosterPlayer[] }),
      ]);
      if (cancelled) return;
      if (!mine) {
        setPhase({ kind: "claim", team, roster: roster.players, guess: matchRosterPlayer(fullName, roster.players) });
        return;
      }
      const onRoster = roster.players.find((r) => r.personId === mine.personId);
      const rosterPhoto = playerPhotoUrl(MEDIA_BASE, onRoster?.photoKey ?? null, "L1");
      setPhase({ kind: "ready", player: mine, photoUrl: rosterPhoto, data: null });
      const [res, photos] = await Promise.all([
        getGeniusPlayerGames(supabase, mine.personId),
        rosterPhoto ? Promise.resolve(null) : fetchPlayerPhotos(supabase, [mine.personId]),
      ]);
      if (cancelled) return;
      const photoUrl = rosterPhoto ?? playerPhotoUrl(MEDIA_BASE, photos?.get(mine.personId) ?? null, "L1");
      setPhase({ kind: "ready", player: mine, photoUrl, data: res.ok ? res.data : "failed" });
    })().catch((e) => {
      console.error("[me] load failed:", e);
      if (!cancelled) setPhase((p) => (p.kind === "ready" ? { ...p, data: "failed" } : { kind: "claim", team, roster: [], guess: null }));
    });
    return () => {
      cancelled = true;
    };
    // `team?.id` and the name are what the lookup depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, teamsLoaded, team?.id, fullName, attempt]);

  const claim = useCallback(async (p: RosterPlayer) => {
    await setMyPlayer(supabase, { personId: p.personId, name: rosterPlayerName(p), number: p.shirtNumber });
    forgetMyLeaguePlayer();
    setAttempt((a) => a + 1);
  }, []);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  return { phase, claim, retry };
}
