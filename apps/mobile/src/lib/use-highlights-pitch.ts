/**
 * The My highlights screen's personal card: who the player is
 * (useMyLeaguePlayer) and their league season so far, as the strip a
 * scouting report shows under a player (seasonStrip: "Season averages ·
 * Superettan Herr 2026/27 · 12 games", PTS first). The season comes from the
 * federation's public statistics page through the `genius` function
 * (player_season), which keeps it per competition for six hours.
 *
 * League data only. A league without stats (district games), a player the
 * page doesn't list or a failed read: the card shows without the strip.
 */
import { useEffect, useState } from "react";
import { getGeniusLeagues, getGeniusPlayerSeason } from "@scoutable/shared/lib/genius-client";
import { catalogToLeagues, parseLeagueCatalog } from "@scoutable/shared/lib/league-catalog";
import { rosterCompetition, seasonStrip } from "@scoutable/shared/lib/highlight-pitch";
import type { League } from "@scoutable/shared/types/league";
import { supabase } from "@/lib/supabase";
import { useMyLeaguePlayer, type MyLeaguePlayer } from "@/lib/use-my-league-player";

export type HighlightsPitchPlayer = MyLeaguePlayer;

export interface SeasonStrip {
  cells: { label: string; value: string }[];
  context: string;
}

export interface HighlightsPitch {
  /** True once the player lookup has settled (with or without a player); the strip may follow. */
  loaded: boolean;
  /** The colour the screen wears: the player's team's, else teal. */
  tint: string;
  player: HighlightsPitchPlayer | null;
  /** Their season in the league, or null (none listed, no stats in that league, or not loaded yet). */
  season: SeasonStrip | null;
}

/** The league catalogue, read once per session (the `leagues` action costs no Genius call). */
let catalogue: Promise<League[]> | null = null;
function leagues(): Promise<League[]> {
  catalogue ??= getGeniusLeagues(supabase).then((r) => {
    const parsed = r.ok ? parseLeagueCatalog(r.data.leagues) : null;
    if (!parsed) {
      catalogue = null;
      return [];
    }
    return catalogToLeagues(parsed);
  });
  return catalogue;
}

const seasons = new Map<string, Promise<SeasonStrip | null>>();

async function loadSeason(player: MyLeaguePlayer): Promise<SeasonStrip | null> {
  if (!player.leagueId || !player.seasonId) return null;
  const competition = rosterCompetition(await leagues(), player.leagueId, player.seasonId);
  if (!competition) return null;
  const res = await getGeniusPlayerSeason(supabase, competition.competitionId, player.personId);
  if (!res.ok || !res.data.player || res.data.player.line.gp <= 0) return null;
  return seasonStrip(competition, player, res.data.player);
}

export function useHighlightsPitch(): HighlightsPitch {
  const { loaded, player, tint } = useMyLeaguePlayer();
  const key = player ? `${player.personId}|${player.leagueId}|${player.seasonId}` : null;
  const [season, setSeason] = useState<{ key: string; strip: SeasonStrip | null } | null>(null);

  useEffect(() => {
    if (!player || !key) return;
    let cancelled = false;
    let p = seasons.get(key);
    if (!p) {
      p = loadSeason(player).catch((e) => {
        console.error("[highlights] season read failed:", e);
        seasons.delete(key);
        return null;
      });
      seasons.set(key, p);
    }
    p.then((strip) => {
      if (!cancelled) setSeason({ key, strip });
    });
    return () => {
      cancelled = true;
    };
    // `key` covers the player and their season.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { loaded, tint, player, season: season && season.key === key ? season.strip : null };
}
