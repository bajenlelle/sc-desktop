/**
 * Client for the `genius` edge function — the only road to Genius Sports data.
 *
 * The function holds the GENIUS_API_KEY (never shipped to clients), enforces a
 * competition allowlist, and caches responses server-side, so repeat calls for
 * the same fixture list or match cost no upstream quota. JWT-authed like
 * report-issue; the invoke pattern and error-token handling mirror feedback.ts.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FeedCheck } from "./feed-check";
import type { GeniusAction, GeniusFixture, GeniusPlayer } from "./genius";
import type { CatalogLeague } from "../types/league";
import type { SeasonPayload } from "./season-payload";
import type { HostedSeasonPlayer } from "./hosted-stats";
import type { PlayerGamesResponse } from "./player-games";

export interface GeniusMatchData {
  fixture: GeniusFixture;
  actions: GeniusAction[];
  players: GeniusPlayer[];
  /** "empty" = the match exists but carries no play-by-play upstream. */
  pbpStatus: "ok" | "empty";
  /** Whether the feed looks whole (lib/feed-check.ts); absent from functions before the stats check. */
  feedCheck?: FeedCheck;
}

export type GeniusResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function invokeGenius<T>(
  supabase: SupabaseClient,
  body: Record<string, unknown>,
): Promise<GeniusResult<T>> {
  const { data, error } = await supabase.functions.invoke("genius", { body });
  if (error) {
    // FunctionsHttpError carries the response; surface the snake token when present.
    let token = "request_failed";
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === "function") {
      try {
        token = (await ctx.json())?.error ?? token;
      } catch {
        // keep generic token
      }
    }
    return { ok: false, error: token };
  }
  return { ok: true, data: data as T };
}

/** Fixture list for one competition (a Genius competition IS a league-season). */
export function getGeniusFixtures(
  supabase: SupabaseClient,
  competitionId: number,
  /**
   * staleOk: a list past the function's 6 h cache is fine, served at once and refreshed behind (pages that show
   * a league). The importer leaves it off: it waits for the fresh list, to find last night's game.
   */
  opts?: { staleOk?: boolean },
): Promise<GeniusResult<{ fixtures: GeniusFixture[] }>> {
  return invokeGenius(supabase, { action: "fixtures", competitionId, ...(opts?.staleOk ? { staleOk: true } : {}) });
}

/**
 * A competition's season for the Stats view: every game's per-team totals and
 * today's standings (season-payload.ts). Cached 12 hours server-side; past that the cached season is served at
 * once and rebuilt behind the response.
 */
export function getGeniusSeason(supabase: SupabaseClient, competitionId: number): Promise<GeniusResult<SeasonPayload>> {
  return invokeGenius(supabase, { action: "season", competitionId });
}

/** Full match payload: fixture + raw actions + participants. */
export function getGeniusMatch(
  supabase: SupabaseClient,
  competitionId: number,
  matchId: number,
): Promise<GeniusResult<GeniusMatchData>> {
  return invokeGenius(supabase, { action: "match", competitionId, matchId });
}

/**
 * Platform-admin only: every competition the API key can see, raw and
 * untrimmed. The once-a-season maintenance tool for finding the new season's
 * competition ids (which go into LEAGUES and the function's allowlist).
 */
export function getGeniusCompetitions(
  supabase: SupabaseClient,
): Promise<GeniusResult<{ competitions: Array<Record<string, unknown>> }>> {
  return invokeGenius(supabase, { action: "competitions" });
}

/**
 * The league catalogue the function serves — the same structure it derives its
 * competition allowlist from, so a season the client can select is always one
 * the function will fetch. Clients keep a bundled copy as a fallback; see
 * parseLeagueCatalog before trusting a response or a cached blob.
 */
export function getGeniusLeagues(
  supabase: SupabaseClient,
): Promise<GeniusResult<{ leagues: CatalogLeague[] }>> {
  return invokeGenius(supabase, { action: "leagues" });
}

/**
 * One player's season averages in a competition, from the federation's public
 * statistics page, which the function reads and keeps per competition for six
 * hours (no Warehouse quota). `player` is null when the page doesn't list them.
 */
export function getGeniusPlayerSeason(
  supabase: SupabaseClient,
  competitionId: number,
  personId: string,
): Promise<GeniusResult<{ player: HostedSeasonPlayer | null }>> {
  return invokeGenius(supabase, { action: "player_season", competitionId, personId });
}

/**
 * One player's current-season games with their own box-score lines (the web's
 * "Your games"). Read from the public box-score pages and cached per game
 * server-side: no Warehouse quota, no import allowance.
 */
export function getGeniusPlayerGames(
  supabase: SupabaseClient,
  personId: string,
): Promise<GeniusResult<PlayerGamesResponse>> {
  return invokeGenius(supabase, { action: "player_games", personId });
}
