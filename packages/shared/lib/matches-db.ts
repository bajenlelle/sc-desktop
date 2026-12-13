/**
 * Database operations for matches and play-by-play events.
 * All queries run through the browser Supabase client — RLS enforces ownership.
 *
 * Each function accepts a SupabaseClient so this module is isomorphic —
 * desktop, web, and mobile pass their own platform-specific client.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { currentUserId } from "./current-user";
import { applyOrgScope, clearLegacyShippedClipsForMatch, type OrgScopeOpts } from "./playlists-db";
import { reportDbError } from "./report";
import type { FinalScore, LibrarySummary, PlaylistFolder, PlayByPlayEvent, StoredMatch, SyncPoint } from "../types/match";
import { parseFinalScore, parseLibrarySummary } from "./library-summary";
import { normalizeSyncPoint } from "./period-sync";
import { normalizeGameMarks } from "./game-marks";
import { readFeedCheck, type FeedCheck } from "./feed-check";
import { placeLatePlays } from "./late-plays";
import type { SearchGameRow } from "./quick-search";

// ---------------------------------------------------------------------------
// DB row types (snake_case columns from Postgres)
// ---------------------------------------------------------------------------

interface MatchRow {
  id: string;
  user_id: string;
  title: string;
  game_date: string | null;
  home_team: { name: string; color: string };
  away_team: { name: string; color: string };
  home_roster: Array<{ jerseyNumber: string; playerName: string }>;
  away_roster: Array<{ jerseyNumber: string; playerName: string }>;
  video_url: string | null;
  sync_point: SyncPoint | null;
  league_id: string | null;
  season_id: string | null;
  stage_id: string | null;
  org_id: string | null;
  is_demo?: boolean;
  source_game_id?: string | null;
  /** Absent on a database the game_marks migration hasn't reached. */
  game_marks?: unknown;
  /** Absent on a database the archive migration hasn't reached. */
  archived_at?: string | null;
  /** Absent on a database the library summary migration hasn't reached. */
  library_summary?: unknown;
  final_score?: unknown;
  /** Absent on a database the stats check migration hasn't reached. */
  stats_check?: unknown;
  created_at: string;
  updated_at: string;
}

interface EventRow {
  id: number;
  match_id: string;
  event_id: number | null;
  type: string;
  sub_type: string | null;
  period: number | null;
  game_clock_time: string | null;
  real_world_time: string | null;
  is_successful: number | null;
  player: PlayByPlayEvent["player"];
  event_team: PlayByPlayEvent["eventTeam"];
  qualifiers: string[] | null;
  // Genius-only columns — null on rows imported from the old scrape.
  x?: number | null;
  y?: number | null;
  area?: string | null;
  shot_clock?: string | null;
  previous_action?: number | null;
  on_court_home?: number[] | null;
  on_court_away?: number[] | null;
  score_home?: number | null;
  score_away?: number | null;
}

// ---------------------------------------------------------------------------
// Converters
// ---------------------------------------------------------------------------

function rowToEvent(e: EventRow): PlayByPlayEvent {
  return {
    eventId: e.event_id ?? 0,
    type: e.type,
    subType: e.sub_type ?? "",
    period: e.period ?? 0,
    gameClockTime: e.game_clock_time ?? "",
    realWorldTime: e.real_world_time ?? "",
    isSuccessful: e.is_successful ?? 0,
    player: e.player ?? null,
    eventTeam: e.event_team ?? null,
    qualifiers: e.qualifiers ?? [],
    x: e.x ?? null,
    y: e.y ?? null,
    area: e.area ?? null,
    shotClock: e.shot_clock ?? null,
    previousAction: e.previous_action ?? null,
    onCourtHome: e.on_court_home ?? null,
    onCourtAway: e.on_court_away ?? null,
    scoreHome: e.score_home ?? null,
    scoreAway: e.score_away ?? null,
  };
}

/**
 * A game's plays as every reader gets them: each row as a play, and the plays
 * the scorer's table logged late placed by their game clock
 * (lib/late-plays.ts). The table keeps the feed's own stamps.
 */
function rowsToEvents(rows: EventRow[]): PlayByPlayEvent[] {
  return placeLatePlays(rows.map(rowToEvent));
}

function rowToStoredMatch(row: MatchRow, events: EventRow[]): StoredMatch {
  return {
    id: row.id,
    title: row.title,
    date: row.game_date ?? "",
    homeTeam: row.home_team,
    awayTeam: row.away_team,
    homeRoster: row.home_roster,
    awayRoster: row.away_roster,
    videoUrl: row.video_url ?? undefined,
    syncPoint: row.sync_point ? normalizeSyncPoint(row.sync_point) : undefined,
    leagueId: row.league_id ?? undefined,
    seasonId: row.season_id ?? undefined,
    stageId: row.stage_id ?? undefined,
    orgId: row.org_id ?? undefined,
    isDemo: row.is_demo ?? false,
    sourceGameId: row.source_game_id ?? undefined,
    ownerId: row.user_id,
    gameMarks: row.game_marks ? normalizeGameMarks(row.game_marks) : undefined,
    archivedAt: row.archived_at ?? undefined,
    librarySummary: parseLibrarySummary(row.library_summary),
    finalScore: parseFinalScore(row.final_score),
    statsCheck: readFeedCheck(row.stats_check),
    events: rowsToEvents(events),
  };
}

// ---------------------------------------------------------------------------
// Save (upsert match + bulk-insert events)
// ---------------------------------------------------------------------------

/**
 * The `matches` row a save writes for its owner. The cloud-games job sends the
 * same columns to its edge function, which writes one row per coach.
 */
export function matchRowData(match: StoredMatch, userId: string): Record<string, unknown> {
  const row: Record<string, unknown> = {
    id: match.id,
    user_id: userId,
    title: match.title,
    game_date: match.date || null,
    home_team: match.homeTeam,
    away_team: match.awayTeam,
    home_roster: match.homeRoster,
    away_roster: match.awayRoster,
    video_url: match.videoUrl ?? null,
  };
  if (match.syncPoint !== undefined) row.sync_point = match.syncPoint;
  if (match.leagueId !== undefined) row.league_id = match.leagueId;
  if (match.seasonId !== undefined) row.season_id = match.seasonId;
  if (match.stageId !== undefined) row.stage_id = match.stageId;
  if (match.orgId !== undefined) row.org_id = match.orgId;
  if (match.sourceGameId !== undefined) row.source_game_id = match.sourceGameId;
  return row;
}

/** The `play_by_play_events` rows of a match (plays without an id are never stored). */
export function eventRowData(match: StoredMatch): Array<Record<string, unknown>> {
  return match.events
    .filter((e) => e.eventId != null)
    .map((e) => ({
      match_id: match.id,
      event_id: e.eventId,
      type: e.type,
      sub_type: e.subType || null,
      period: e.period || null,
      game_clock_time: e.gameClockTime || null,
      // A play placed by its game clock on read is stored with the feed's own stamp, as it came.
      real_world_time: (e.loggedAt ?? e.realWorldTime) || null,
      is_successful: e.isSuccessful,
      player: e.player ?? null,
      event_team: e.eventTeam ?? null,
      qualifiers: e.qualifiers.length > 0 ? e.qualifiers : null,
      x: e.x ?? null,
      y: e.y ?? null,
      area: e.area ?? null,
      shot_clock: e.shotClock ?? null,
      previous_action: e.previousAction ?? null,
      on_court_home: e.onCourtHome ?? null,
      on_court_away: e.onCourtAway ?? null,
      score_home: e.scoreHome ?? null,
      score_away: e.scoreAway ?? null,
    }));
}

export async function saveMatch(
  supabase: SupabaseClient,
  match: StoredMatch,
  opts?: {
    /**
     * Overwrite existing event rows instead of keeping them — for re-imports,
     * where the league may have corrected play-by-play data. Same
     * (match_id, event_id) keys, so playlist clips are unaffected.
     */
    refreshEvents?: boolean;
  }
): Promise<void> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) throw new Error("Not authenticated");

  const matchData = matchRowData(match, user.id);
  const { error: matchError } = await supabase.from("matches").upsert(matchData, { onConflict: "id" });
  if (matchError) {
    if (matchError.message.includes("license_locked"))
      throw new Error(
        "This organization's license has expired — importing is paused until it's renewed."
      );
    throw new Error(`Failed to save match: ${matchError.message}`);
  }

  try {
    await saveEvents(supabase, match, opts?.refreshEvents ?? false);
  } finally {
    // A re-import may have rewritten the plays: the next read takes them fresh.
    invalidateMatchEvents([match.id]);
  }
}

/**
 * Rewrites a game's plays from the league, in place (same match and event ids,
 * so clips keep working), for "Update game" in the game view. Plays the feed no
 * longer has stay, as on a re-import. The game's row is untouched.
 */
export async function savePlays(supabase: SupabaseClient, matchId: string, events: PlayByPlayEvent[]): Promise<void> {
  try {
    await saveEvents(supabase, { id: matchId, events } as StoredMatch, true);
  } finally {
    invalidateMatchEvents([matchId]);
  }
}

async function saveEvents(supabase: SupabaseClient, match: StoredMatch, refreshEvents: boolean): Promise<void> {
  if (match.events.length > 0) {
    const eventRows = eventRowData(match);

    if (eventRows.length > 0) {
      const { error: eventsError } = await supabase
        .from("play_by_play_events")
        .upsert(eventRows, {
          onConflict: "match_id,event_id",
          ignoreDuplicates: !refreshEvents,
        });
      if (eventsError) throw new Error(`Failed to save events: ${eventsError.message}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Duplicate detection for re-imports
// ---------------------------------------------------------------------------

/**
 * Finds the caller's existing import of a fixture in a given space, by the
 * league API's stable game uuid. Lets the import flow update in place
 * instead of creating an identically-named duplicate. Newest first, so
 * pre-existing legacy duplicates resolve to the most recent copy.
 */
export async function findMatchBySourceGame(
  supabase: SupabaseClient,
  sourceGameId: string,
  orgId?: string
): Promise<{ id: string; title: string; videoUrl?: string; syncPoint?: SyncPoint } | null> {
  const uid = await currentUserId(supabase);
  if (!uid) return null;

  let query = supabase
    .from("matches")
    .select("id, title, video_url, sync_point")
    .eq("user_id", uid)
    .eq("source_game_id", sourceGameId);
  if (orgId) query = query.eq("org_id", orgId);

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(1);
  if (error || !data || data.length === 0) return null;
  const row = data[0] as { id: string; title: string; video_url: string | null; sync_point: SyncPoint | null };
  return {
    id: row.id,
    title: row.title,
    videoUrl: row.video_url ?? undefined,
    syncPoint: row.sync_point ? normalizeSyncPoint(row.sync_point) : undefined,
  };
}

/**
 * Which of these games the caller already imported into the space — the
 * picker's "Imported" tags. Same rows findMatchBySourceGame would find. A read
 * error reads as "none imported": the tags are a hint, never a gate.
 */
export async function findImportedSourceGames(
  supabase: SupabaseClient,
  sourceGameIds: string[],
  orgId?: string
): Promise<Set<string>> {
  if (sourceGameIds.length === 0) return new Set();
  const uid = await currentUserId(supabase);
  if (!uid) return new Set();

  let query = supabase
    .from("matches")
    .select("source_game_id")
    .eq("user_id", uid)
    .in("source_game_id", sourceGameIds);
  if (orgId) query = query.eq("org_id", orgId);

  const { data, error } = await query;
  if (error || !data) return new Set();
  return new Set((data as { source_game_id: string | null }[]).map((r) => r.source_game_id).filter((x): x is string => !!x));
}

// ---------------------------------------------------------------------------
// Load a single match with its events
// ---------------------------------------------------------------------------

export async function getMatch(supabase: SupabaseClient, id: string): Promise<StoredMatch | null> {
  const [matchRes, eventsRes] = await Promise.all([
    supabase.from("matches").select("*").eq("id", id).single(),
    supabase
      .from("play_by_play_events")
      .select("*")
      .eq("match_id", id)
      .order("real_world_time", { ascending: true }),
  ]);

  if (matchRes.error || !matchRes.data) return null;

  return rowToStoredMatch(
    matchRes.data as MatchRow,
    (eventsRes.data ?? []) as EventRow[]
  );
}

// ---------------------------------------------------------------------------
// List all matches for the current user
// ---------------------------------------------------------------------------

/**
 * ownOnly matters wherever matches are BROWSED (Library, Home, Clip
 * Browser): RLS also grants read on teammates' matches referenced by shared
 * playlists, and without the filter those render as if they were the
 * user's own. Consumption surfaces (my-playlists) omit it — they need the
 * shared matches for titles and clip metadata.
 */
export async function listMatches(
  supabase: SupabaseClient,
  orgId?: string,
  opts?: { ownOnly?: boolean }
): Promise<StoredMatch[]> {
  let query = supabase
    .from("matches")
    .select("*, play_by_play_events(*)")
    .order("created_at", { ascending: false });
  if (orgId) query = query.eq("org_id", orgId);
  if (opts?.ownOnly) {
    const uid = await currentUserId(supabase);
    if (!uid) return [];
    query = query.eq("user_id", uid);
  }

  const { data, error } = await query;
  if (error || !data) return [];

  return (data as (MatchRow & { play_by_play_events: EventRow[] })[]).map((row) =>
    rowToStoredMatch(row, row.play_by_play_events ?? [])
  );
}

// ---------------------------------------------------------------------------
// Fetch events for a specific set of match IDs in a single query
// ---------------------------------------------------------------------------

/**
 * A game's play-by-play is written once, at import (saveMatch), and only
 * replaced by a re-import or removed with the game (deleteMatch), so it is
 * read once per session: every page after the first, and every page open
 * after that, takes it from here. That read is the biggest one the apps
 * make (~225 KB of JSON per game).
 *
 * Keyed by user as well as game: RLS shows a playlist recipient only the
 * plays behind its clips, so one account's full list must never serve
 * another signed in on the same device. For the same reason a recipient's
 * entry is only as complete as their shares were when it was read: a new
 * playlist from that game brings plays the entry lacks. Callers that play
 * shared clips name the plays they need (`required`), and an entry missing
 * any of them is read again. An entry lasts an hour (the desktop
 * stays open for days: a correction on the server, or a re-import from
 * another device, arrives within the hour) and a reload empties it all. The
 * arrays are shared between callers: read them, never mutate them.
 */
const EVENTS_CACHE_MS = 60 * 60_000;
const eventsCache = new Map<string, { at: number; events: PlayByPlayEvent[] }>();
/**
 * A game's read in flight, shared by every caller asking for it meanwhile:
 * its plays, "absent" when the read came back without it (RLS, or deleted),
 * "failed" when the read itself failed.
 */
type GameRead = PlayByPlayEvent[] | "absent" | "failed";
const eventsInflight = new Map<string, Promise<GameRead>>();

/**
 * Just these plays (`<match>:<event>` keys), not their whole games: what a picker needs to say who is in
 * a playlist's clips (lib/playlist-source.ts). Keyed the same way; a play the reader may not see, or that
 * is gone, is absent. One game per query (event ids repeat across games, so a query over several games
 * would ask for their cross product and PostgREST's row cap would cut it silently), at most PLAYS_SLICE
 * ids each, PLAYS_PARALLEL queries at a time. Throws when a read fails.
 */
export async function listPlaysByKeys(supabase: SupabaseClient, keys: readonly string[]): Promise<Map<string, PlayByPlayEvent>> {
  const out = new Map<string, PlayByPlayEvent>();
  const byMatch = new Map<string, Set<number>>();
  for (const key of new Set(keys)) {
    const at = key.lastIndexOf(":");
    const matchId = key.slice(0, at);
    const eventId = Number(key.slice(at + 1));
    if (!matchId || !Number.isInteger(eventId)) continue;
    const ids = byMatch.get(matchId) ?? new Set<number>();
    ids.add(eventId);
    byMatch.set(matchId, ids);
  }
  const jobs: { matchId: string; eventIds: number[] }[] = [];
  for (const [matchId, ids] of byMatch) {
    const all = [...ids];
    for (let i = 0; i < all.length; i += PLAYS_SLICE) jobs.push({ matchId, eventIds: all.slice(i, i + PLAYS_SLICE) });
  }
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { matchId, eventIds } = jobs[next++];
      const { data, error } = await supabase.from("play_by_play_events").select("*").eq("match_id", matchId).in("event_id", eventIds);
      if (error) {
        reportDbError("listPlaysByKeys", error);
        throw new Error(`Failed to read the plays: ${error.message}`);
      }
      for (const row of (data ?? []) as EventRow[]) out.set(`${row.match_id}:${row.event_id}`, rowToEvent(row));
    }
  };
  await Promise.all(Array.from({ length: Math.min(PLAYS_PARALLEL, jobs.length) }, worker));
  return out;
}
/** Event ids per query: well under PostgREST's 1000-row cap, short enough for a URL. */
const PLAYS_SLICE = 300;
/** Queries in flight at once. */
const PLAYS_PARALLEL = 4;

/** The plays a caller needs, by game: event ids per match id. */
export type RequiredPlays = ReadonlyMap<string, ReadonlySet<number>>;

/** Whether a game's list holds every play the caller needs from it. */
function coversPlays(events: readonly PlayByPlayEvent[], needed: ReadonlySet<number> | undefined): boolean {
  if (!needed || needed.size === 0) return true;
  if (events.length < needed.size) return false;
  const have = new Set(events.map((e) => e.eventId));
  for (const id of needed) if (!have.has(id)) return false;
  return true;
}

/** Forgets the cached play-by-play of these games (all games without ids), for every user. */
export function invalidateMatchEvents(matchIds?: readonly string[]): void {
  if (!matchIds) {
    eventsCache.clear();
    return;
  }
  const ids = new Set(matchIds);
  for (const key of [...eventsCache.keys()]) {
    if (ids.has(key.slice(key.indexOf(":") + 1))) eventsCache.delete(key);
  }
}

/**
 * The play-by-play of these games, from the cache where it can. `required`
 * names the plays the caller will look up; a cached (or in-flight) list
 * missing any of them is read again rather than served. A failed read
 * leaves its games out (listEventsForMatchesChecked names them).
 */
export async function listEventsForMatches(
  supabase: SupabaseClient,
  matchIds: string[],
  opts?: { required?: RequiredPlays },
): Promise<Record<string, PlayByPlayEvent[]>> {
  return (await listEventsForMatchesChecked(supabase, matchIds, opts)).byMatch;
}

/**
 * listEventsForMatches, also naming the games whose read failed (the query
 * errored, for this caller or for the read it shared). A game the reader may
 * not see, or that is gone, is absent from both: it was read, and has no
 * plays to show. A failed game is never cached: the next call reads it again.
 */
export async function listEventsForMatchesChecked(
  supabase: SupabaseClient,
  matchIds: string[],
  opts?: { required?: RequiredPlays },
): Promise<{ byMatch: Record<string, PlayByPlayEvent[]>; failed: string[] }> {
  if (matchIds.length === 0) return { byMatch: {}, failed: [] };
  const uid = await currentUserId(supabase);
  const required = opts?.required;
  const byMatch: Record<string, PlayByPlayEvent[]> = {};
  const failed = new Set<string>();

  /** One read for these games; registers itself so concurrent callers share it. */
  const readGames = (ids: string[]): Promise<void> => {
    const read = (async () => {
      const { data, error } = await supabase
        .from("matches")
        .select("id, play_by_play_events(*)")
        .in("id", ids);
      if (error || !data) return null;
      const fetched: Record<string, PlayByPlayEvent[]> = {};
      for (const row of data as { id: string; play_by_play_events: EventRow[] }[]) {
        fetched[row.id] = rowsToEvents(row.play_by_play_events ?? []);
      }
      return fetched;
    })();
    for (const id of ids) {
      const key = `${uid}:${id}`;
      const one: Promise<GameRead> = read.then((fetched) => (fetched ? fetched[id] ?? "absent" : "failed"));
      if (uid) {
        eventsInflight.set(key, one);
        void one.finally(() => {
          if (eventsInflight.get(key) === one) eventsInflight.delete(key);
        });
      }
    }
    return read.then((fetched) => {
      if (!fetched) {
        for (const id of ids) failed.add(id);
        return;
      }
      for (const [id, events] of Object.entries(fetched)) {
        byMatch[id] = events;
        // A game RLS didn't return isn't cached: the next call asks again.
        if (uid) eventsCache.set(`${uid}:${id}`, { at: Date.now(), events });
      }
    });
  };

  const waits: Promise<unknown>[] = [];
  const need: string[] = [];
  // Games whose in-flight read came back without a play this caller needs:
  // it started before that play was shared, so ask once more after it.
  const again: string[] = [];
  for (const id of new Set(matchIds)) {
    const key = `${uid}:${id}`;
    const hit = uid ? eventsCache.get(key) : undefined;
    if (hit && Date.now() - hit.at < EVENTS_CACHE_MS && coversPlays(hit.events, required?.get(id))) {
      byMatch[id] = hit.events;
      continue;
    }
    const pending = uid ? eventsInflight.get(key) : undefined;
    if (pending) {
      waits.push(
        pending.then((got) => {
          if (got === "failed") failed.add(id);
          else if (got === "absent") return;
          else if (coversPlays(got, required?.get(id))) byMatch[id] = got;
          else again.push(id);
        }),
      );
    } else need.push(id);
  }
  if (need.length > 0) waits.push(readGames(need));
  await Promise.all(waits);
  if (again.length > 0) await readGames(again);
  return { byMatch, failed: [...failed] };
}

// ---------------------------------------------------------------------------
// Update sync point only (fast re-calibration)
// ---------------------------------------------------------------------------

/** A write to a game the caller can read but doesn't own (another coach's copy, from a shared playlist). */
export class NotOwnGameError extends Error {
  readonly notOwnGame = true;
}

/** Whether `e` is a NotOwnGameError: its message is for the coach as it stands. */
export function isNotOwnGameError(e: unknown): e is NotOwnGameError {
  return e instanceof Error && (e as Partial<NotOwnGameError>).notOwnGame === true;
}

export async function updateSyncPoint(
  supabase: SupabaseClient,
  matchId: string,
  syncPoint: SyncPoint | null,
  /** `moved: false` when the save places every play where it was (a play marked as checked): no shipped clip is touched. */
  opts: { moved?: boolean } = {},
): Promise<{ clearedShippedClips: number }> {
  const { data, error } = await supabase
    .from("matches")
    .update({ sync_point: syncPoint })
    .eq("id", matchId)
    .select("id");
  if (error) throw new Error(`Failed to update sync point: ${error.message}`);
  // Zero rows: RLS kept the update away. A coach can open another coach's copy of a game from a playlist that
  // coach shared (my-playlists' game link), and a sync fixed there must not look saved when it wasn't.
  if (!data || data.length === 0) throw new NotOwnGameError("The sync wasn't saved: this game belongs to the coach who imported it.");
  if (opts.moved === false) return { clearedShippedClips: 0 };
  return { clearedShippedClips: await invalidateShippedClips(supabase, matchId) };
}

/**
 * A sync change moves the cut of every clip it reaches. Uploads whose key
 * records where they were cut are compared and re-cut by the desktop in the
 * background (players keep the old file until the new one is up); uploads
 * from before keys carried a start can't be compared, so they stop being
 * served (see clearLegacyShippedClipsForMatch). Best-effort: a failed
 * invalidation must never fail the sync save itself.
 */
async function invalidateShippedClips(
  supabase: SupabaseClient,
  matchId: string,
): Promise<number> {
  try {
    return await clearLegacyShippedClipsForMatch(supabase, matchId);
  } catch (e) {
    reportDbError("clearLegacyShippedClipsForMatch", {
      message: e instanceof Error ? e.message : String(e),
    });
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Update video URL after TUS upload
// ---------------------------------------------------------------------------

export async function updateVideoUrl(
  supabase: SupabaseClient,
  matchId: string,
  videoUrl: string,
): Promise<void> {
  const { data, error } = await supabase
    .from("matches")
    .update({ video_url: videoUrl })
    .eq("id", matchId)
    .select("id");
  if (error) throw new Error(`Failed to update video URL: ${error.message}`);
  // Zero rows means RLS filtered the update away (not this user's match, or a
  // stale id) — without this check a relink LOOKS successful (optimistic UI,
  // working playback) but the DB row never changed, so the missing-video gate
  // comes back on the next probe and even a restart doesn't fix it.
  if (!data || data.length === 0) {
    throw new Error("The video link wasn't saved — this game may belong to another account.");
  }
}

// ---------------------------------------------------------------------------
// Update match metadata (title, date, teams, rosters, sync point)
// ---------------------------------------------------------------------------

export async function updateMatchMeta(
  supabase: SupabaseClient,
  matchId: string,
  updates: {
    title?: string;
    date?: string;
    homeTeam?: { name: string; color: string };
    awayTeam?: { name: string; color: string };
    homeRoster?: Array<{ jerseyNumber: string; playerName: string }>;
    awayRoster?: Array<{ jerseyNumber: string; playerName: string }>;
    syncPoint?: SyncPoint | null;
  }
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (updates.title !== undefined) row.title = updates.title;
  if (updates.date !== undefined) row.game_date = updates.date || null;
  if (updates.homeTeam !== undefined) row.home_team = updates.homeTeam;
  if (updates.awayTeam !== undefined) row.away_team = updates.awayTeam;
  if (updates.homeRoster !== undefined) row.home_roster = updates.homeRoster;
  if (updates.awayRoster !== undefined) row.away_roster = updates.awayRoster;
  if ("syncPoint" in updates) row.sync_point = updates.syncPoint ?? null;
  const { error } = await supabase.from("matches").update(row).eq("id", matchId);
  if (error) throw new Error(`Failed to update match: ${error.message}`);
  // Same invalidation as updateSyncPoint: uploads cut with the old sync must
  // not survive a sync change through this path either.
  if ("syncPoint" in updates) await invalidateShippedClips(supabase, matchId);
}

// ---------------------------------------------------------------------------
// Delete a match and all its events
// ---------------------------------------------------------------------------

export async function deleteMatch(supabase: SupabaseClient, matchId: string): Promise<void> {
  invalidateMatchEvents([matchId]);
  await supabase.from("play_by_play_events").delete().eq("match_id", matchId);
  const { error } = await supabase.from("matches").delete().eq("id", matchId);
  if (error) throw new Error(`Failed to delete match: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Archive a match (hidden from the desktop's Library, Home and Add clips)
// ---------------------------------------------------------------------------

/** Archives the game (`archived: true`) or brings it back; returns the `archived_at` the database stored. */
export async function setMatchArchived(
  supabase: SupabaseClient,
  matchId: string,
  archived: boolean,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("matches")
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", matchId)
    .select("archived_at");
  if (error) throw new Error(`Failed to change the game's archive state: ${error.message}`);
  // Zero rows means RLS filtered the update away (not this user's game, or a
  // stale id): without this check the game would look archived until the next
  // load, as with updateVideoUrl.
  if (!data || data.length === 0) {
    throw new Error("The game wasn't changed — it may belong to another account.");
  }
  return (data[0] as { archived_at: string | null }).archived_at;
}

/**
 * Keeps what the Games page reads about a game (lib/library-summary.ts): its
 * readings for its video and sync, its final score and the league's check of
 * its stats (lib/feed-check.ts). Only those columns:
 * a save never touches the game itself, and a database the migrations
 * haven't reached (42703, or PostgREST's PGRST204) is left alone, so an
 * import never fails on them.
 */
export async function saveGameReadings(
  supabase: SupabaseClient,
  matchId: string,
  patch: { librarySummary?: LibrarySummary; finalScore?: FinalScore | null; statsCheck?: FeedCheck | null },
): Promise<boolean> {
  const row: Record<string, unknown> = {};
  if (patch.librarySummary !== undefined) row.library_summary = patch.librarySummary;
  if (patch.finalScore !== undefined) row.final_score = patch.finalScore;
  if (patch.statsCheck !== undefined) row.stats_check = patch.statsCheck;
  if (Object.keys(row).length === 0) return true;
  const { error } = await supabase.from("matches").update(row).eq("id", matchId);
  if (!error) return true;
  if (error.code !== "42703" && error.code !== "PGRST204") reportDbError("saveGameReadings", error);
  return false;
}

// ---------------------------------------------------------------------------
// Playlist folders
// ---------------------------------------------------------------------------

interface FolderRow {
  id: string;
  user_id: string;
  name: string;
  sort_order: number;
  parent_id: string | null;
  org_id: string | null;
  created_at: string;
}

function rowToFolder(row: FolderRow): PlaylistFolder {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    parentId: row.parent_id ?? undefined,
    orgId: row.org_id ?? undefined,
  };
}

export async function listFolders(
  supabase: SupabaseClient,
  orgId?: string,
  opts?: OrgScopeOpts,
): Promise<PlaylistFolder[]> {
  let query = supabase
    .from("playlist_folders")
    .select("*");
  query = applyOrgScope(query, orgId, opts);
  const { data, error } = await query.order("sort_order", { ascending: true });
  if (error || !data) return [];
  return (data as FolderRow[]).map(rowToFolder);
}

export async function createFolder(
  supabase: SupabaseClient,
  name: string,
  parentId?: string,
  orgId?: string,
): Promise<PlaylistFolder> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) throw new Error("Not authenticated");
  const { data, error } = await supabase
    .from("playlist_folders")
    .insert({ user_id: user.id, name, sort_order: 0, parent_id: parentId ?? null, org_id: orgId ?? null })
    .select()
    .single();
  if (error || !data) throw new Error(`Failed to create folder: ${error?.message}`);
  return rowToFolder(data as FolderRow);
}

export async function updateFolder(
  supabase: SupabaseClient,
  id: string,
  patch: { name?: string; sortOrder?: number; parentId?: string | null }
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.sortOrder !== undefined) row.sort_order = patch.sortOrder;
  // "key in patch" so an explicit null re-parents to root, omission leaves unchanged.
  if ("parentId" in patch) row.parent_id = patch.parentId ?? null;
  const { error } = await supabase.from("playlist_folders").update(row).eq("id", id);
  if (error) throw new Error(`Failed to update folder: ${error.message}`);
}

export async function deleteFolder(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.from("playlist_folders").delete().eq("id", id);
  if (error) throw new Error(`Failed to delete folder: ${error.message}`);
}

// ---------------------------------------------------------------------------
// List all matches WITHOUT loading events (fast — for match title resolution)
// ---------------------------------------------------------------------------

export async function listMatchesLight(
  supabase: SupabaseClient,
  orgId?: string,
  /** withEventCount fills eventCount (a count per game, not the plays). */
  opts?: { ownOnly?: boolean; includeUnscoped?: boolean; withEventCount?: boolean }
): Promise<StoredMatch[]> {
  let query = supabase
    .from("matches")
    .select(opts?.withEventCount ? "*, play_by_play_events(count)" : "*")
    .order("created_at", { ascending: false });
  // Same scoping contract as listPlaylists/listFolders (applyOrgScope):
  // includeUnscoped admits legacy org_id-NULL rows. Callers that pass it for
  // playlists MUST pass it here too, or those playlists reference matches
  // the page can't see and their clips silently vanish.
  if (orgId) {
    query = opts?.includeUnscoped
      ? query.or(`org_id.eq.${orgId},org_id.is.null`)
      : query.eq("org_id", orgId);
  }
  if (opts?.ownOnly) {
    const uid = await currentUserId(supabase);
    if (!uid) return [];
    query = query.eq("user_id", uid);
  }
  const { data, error } = await query;
  // Graceful degrade, but never silently: an empty result from a FAILED query
  // looks identical to an empty library to callers (the playlists page keeps
  // stale match state, gates flip to wrong reasons), so make it visible.
  if (error) reportDbError("listMatchesLight", error);
  if (error || !data) return [];
  return (data as unknown as (MatchRow & { play_by_play_events?: { count: number }[] })[]).map((row) => {
    const match = rowToStoredMatch(row, []);
    if (opts?.withEventCount) match.eventCount = row.play_by_play_events?.[0]?.count ?? 0;
    return match;
  });
}

const MATCH_INDEX_COLUMNS = "id, title, game_date, home_team, away_team, created_at";

/**
 * The caller's games in the space as the search reads them
 * (lib/quick-search.ts): the games the Library lists, with their titles,
 * teams and dates, and none of the rosters, game marks or plays a full row
 * carries. Throws when the read fails.
 */
export async function listMatchIndex(supabase: SupabaseClient, orgId?: string): Promise<SearchGameRow[]> {
  const uid = await currentUserId(supabase);
  if (!uid) return [];
  const read = (columns: string) => {
    const query = supabase.from("matches").select(columns).eq("user_id", uid);
    return orgId ? query.eq("org_id", orgId) : query;
  };
  let { data, error } = await read(`${MATCH_INDEX_COLUMNS}, archived_at`);
  // A database the archive migration (20261112100000) hasn't reached still lists its games, none of them archived.
  if (error?.code === "42703") ({ data, error } = await read(MATCH_INDEX_COLUMNS));
  if (error) {
    reportDbError("listMatchIndex", error);
    throw new Error(`Failed to load games: ${error.message}`);
  }
  type Row = {
    id: string;
    title: string;
    game_date: string | null;
    home_team: { name?: string } | null;
    away_team: { name?: string } | null;
    created_at: string | null;
    archived_at?: string | null;
  };
  return ((data ?? []) as unknown as Row[]).map((r) => ({
    id: r.id,
    title: r.title,
    date: r.game_date || null,
    homeTeam: r.home_team?.name ?? "",
    awayTeam: r.away_team?.name ?? "",
    archivedAt: r.archived_at ?? null,
    createdAt: r.created_at ?? null,
  }));
}

/**
 * Light rows (no plays) for these games, as far as RLS lets the caller see
 * them: a colleague's games behind a playlist's clips, in one read. A game
 * the caller can't see is simply absent.
 */
export async function listMatchesByIds(supabase: SupabaseClient, ids: readonly string[]): Promise<StoredMatch[]> {
  if (ids.length === 0) return [];
  const { data, error } = await supabase.from("matches").select("*").in("id", [...new Set(ids)]);
  if (error) reportDbError("listMatchesByIds", error);
  if (error || !data) return [];
  return (data as MatchRow[]).map((row) => rowToStoredMatch(row, []));
}

/** Whether the space has a game of the caller's own (not the sample game, not archived): one row read at most. */
export async function hasOwnGameIn(supabase: SupabaseClient, orgId: string): Promise<boolean> {
  const { count, error } = await supabase
    .from("matches")
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId)
    .eq("is_demo", false)
    .is("archived_at", null);
  if (error) reportDbError("hasOwnGameIn", error);
  return (count ?? 0) > 0;
}

export async function countMatchesThisMonth(supabase: SupabaseClient): Promise<number> {
  const now = new Date();
  const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const { count } = await supabase
    .from("matches")
    .select("*", { count: "exact", head: true })
    .gte("created_at", startOfMonth)
    .eq("is_demo", false);
  return count ?? 0;
}

/**
 * How many games the caller has ever imported, in any space. Read from the
 * import log: the sample game never counts and a deleted game still does.
 * Null means unknown (no session, or the read failed), which is not zero.
 */
export async function countOwnImports(supabase: SupabaseClient): Promise<number | null> {
  const uid = await currentUserId(supabase);
  if (!uid) return null;
  const { count, error } = await supabase
    .from("import_log")
    .select("*", { count: "exact", head: true })
    .eq("user_id", uid);
  if (error || count === null) return null;
  return count;
}

/**
 * Copy the sample game into the caller's personal org so a brand-new user
 * can try clips → playlists with zero footage. Server-side idempotent (once
 * per user, ever); returns the new match id, or null when it no-ops
 * (already seeded, org not personal, or no template configured yet).
 */
export async function seedDemoMatch(supabase: SupabaseClient, orgId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("seed_demo_match", { p_org_id: orgId });
  if (error) throw new Error(`Failed to seed demo match: ${error.message}`);
  return (data as string | null) ?? null;
}

export async function countClubMatchesThisMonth(
  supabase: SupabaseClient,
  ntLeagueIds: string[],
  orgId?: string
): Promise<number> {
  const { data } = await supabase.rpc("count_club_matches_this_month", {
    p_nt_league_ids: ntLeagueIds,
    ...(orgId ? { p_org_id: orgId } : {}),
  });
  return (data as number) ?? 0;
}
