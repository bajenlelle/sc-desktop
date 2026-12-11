/**
 * Per-clip watch history for shared playlists.
 *
 * Rows are written by the player as they watch and read back to show what's
 * new, how far through a playlist they are, and where to resume. The playlist
 * owner can also read them (RLS), which is what the coach-facing view will
 * use.
 *
 * Each function accepts a SupabaseClient so this module is isomorphic.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { reportDbError } from "./report";
import { currentUserId } from "./current-user";

export interface ClipView {
  playlistId: string;
  matchId: string;
  eventId: number;
  watchedAt: string;
}

interface ClipViewRow {
  playlist_id: string;
  match_id: string;
  event_id: number;
  watched_at: string;
}

/** Stable key for a watched clip within a playlist. */
export function clipViewKey(playlistId: string, matchId: string, eventId: number): string {
  return `${playlistId}:${matchId}:${eventId}`;
}

/**
 * Every clip the current user has watched, across all playlists.
 *
 * The explicit user filter matters: RLS also grants playlist OWNERS read on
 * recipients' rows, so an unfiltered select would silently mix other
 * people's views into a coach's own progress.
 */
export async function listMyClipViews(supabase: SupabaseClient): Promise<ClipView[]> {
  const uid = await currentUserId(supabase);
  if (!uid) return [];
  const { data, error } = await supabase
    .from("clip_views")
    .select("playlist_id, match_id, event_id, watched_at")
    .eq("user_id", uid);
  if (error) { reportDbError("listMyClipViews", error); return []; }
  return ((data ?? []) as ClipViewRow[]).map((r) => ({
    playlistId: r.playlist_id,
    matchId: r.match_id,
    eventId: r.event_id,
    watchedAt: r.watched_at,
  }));
}

export interface PlaylistClipView extends ClipView {
  userId: string;
}

/**
 * All recipients' views for the given playlists — the coach dashboard's
 * source. RLS (clip_views_owner_read) restricts this to playlists the
 * caller OWNS; for anything else it simply returns their own rows.
 */
export async function listPlaylistClipViews(
  supabase: SupabaseClient,
  playlistIds: string[],
): Promise<PlaylistClipView[]> {
  if (playlistIds.length === 0) return [];
  const { data, error } = await supabase
    .from("clip_views")
    .select("user_id, playlist_id, match_id, event_id, watched_at")
    .in("playlist_id", playlistIds);
  if (error) { reportDbError("listPlaylistClipViews", error); return []; }
  return ((data ?? []) as (ClipViewRow & { user_id: string })[]).map((r) => ({
    userId: r.user_id,
    playlistId: r.playlist_id,
    matchId: r.match_id,
    eventId: r.event_id,
    watchedAt: r.watched_at,
  }));
}

/**
 * Record that the current user watched a clip.
 *
 * Idempotent: re-watching updates nothing, so callers can fire this without
 * tracking whether they've already sent it. Errors are swallowed — a missed
 * view row must never interrupt playback.
 */
export async function markClipWatched(
  supabase: SupabaseClient,
  playlistId: string,
  matchId: string,
  eventId: number,
): Promise<void> {
  const uid = await currentUserId(supabase);
  if (!uid) return;

  const { error } = await supabase
    .from("clip_views")
    .upsert(
      {
        user_id: uid,
        playlist_id: playlistId,
        match_id: matchId,
        event_id: eventId,
      },
      { onConflict: "user_id,playlist_id,match_id,event_id", ignoreDuplicates: true },
    );
  if (error) reportDbError("markClipWatched", error);
}

// ---------------------------------------------------------------------------
// A coach's own clips (custom_clips): watched marks in custom_clip_views
// ---------------------------------------------------------------------------
// Their own table, because released player apps upsert clip_views on its
// primary key (user, playlist, match, event), which a clip without a play
// can't fill (20261215100000_custom_clips.sql). A database the migration
// hasn't reached reads as nothing watched and takes no writes.

/** PostgREST's and Postgres's "no such table". */
const MISSING_TABLE = new Set(["PGRST205", "42P01"]);

export interface CustomClipView {
  playlistId: string;
  clipId: string;
  watchedAt: string;
}

interface CustomClipViewRow {
  playlist_id: string;
  custom_clip_id: string;
  watched_at: string;
}

/**
 * Stable key for a watched custom clip within a playlist, beside a play's
 * clipViewKey ("<playlist>:<match>:<event>"): "<playlist>:c:<clip id>". The
 * table has no match, so the key goes without one; a match id is never "c".
 */
export function customClipViewKey(playlistId: string, clipId: string): string {
  return `${playlistId}:c:${clipId}`;
}

/** Every custom clip the current user has watched, across all playlists (own rows only, as listMyClipViews). */
export async function listMyCustomClipViews(supabase: SupabaseClient): Promise<CustomClipView[]> {
  const uid = await currentUserId(supabase);
  if (!uid) return [];
  const { data, error } = await supabase
    .from("custom_clip_views")
    .select("playlist_id, custom_clip_id, watched_at")
    .eq("user_id", uid);
  if (error) {
    if (!MISSING_TABLE.has(error.code)) reportDbError("listMyCustomClipViews", error);
    return [];
  }
  return ((data ?? []) as CustomClipViewRow[]).map((r) => ({
    playlistId: r.playlist_id,
    clipId: r.custom_clip_id,
    watchedAt: r.watched_at,
  }));
}

/**
 * Record that the current user watched a custom clip in a playlist.
 * Idempotent and quiet, as markClipWatched: a missed row never interrupts
 * playback.
 */
export async function markCustomClipWatched(supabase: SupabaseClient, playlistId: string, clipId: string): Promise<void> {
  const uid = await currentUserId(supabase);
  if (!uid) return;
  const { error } = await supabase
    .from("custom_clip_views")
    .upsert(
      { user_id: uid, playlist_id: playlistId, custom_clip_id: clipId },
      { onConflict: "user_id,playlist_id,custom_clip_id", ignoreDuplicates: true },
    );
  if (error && !MISSING_TABLE.has(error.code)) reportDbError("markCustomClipWatched", error);
}

/**
 * Both kinds of watched marks as one set of keys (clipViewKey and
 * customClipViewKey), with the newest watch per playlist: what a players'
 * surface reads its NEW badges, progress and continue-watching order from.
 */
export function watchedState(
  plays: readonly ClipView[],
  custom: readonly CustomClipView[],
): { keys: string[]; lastWatched: Map<string, string> } {
  const keys = [
    ...plays.map((v) => clipViewKey(v.playlistId, v.matchId, v.eventId)),
    ...custom.map((v) => customClipViewKey(v.playlistId, v.clipId)),
  ];
  const lastWatched = new Map<string, string>();
  for (const v of [...plays, ...custom]) {
    const prev = lastWatched.get(v.playlistId);
    if (!prev || v.watchedAt > prev) lastWatched.set(v.playlistId, v.watchedAt);
  }
  return { keys, lastWatched };
}
