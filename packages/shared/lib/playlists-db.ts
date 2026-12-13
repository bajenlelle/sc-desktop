/**
 * Database operations for the playlists and playlist_clips tables.
 * Clips and text cards are stored in the playlist_clips relational table.
 * All queries run through the browser Supabase client — RLS enforces ownership.
 *
 * Each function accepts a SupabaseClient so this module is isomorphic —
 * desktop, web, and mobile pass their own platform-specific client.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { reportDbError } from "./report";
import { currentUserId } from "./current-user";
import type { Playlist, PlaylistItem, PlaylistClipItem, PlaylistKind, PlaylistTextCard, PlaylistCustomItem } from "../types/match";
import type { ReportListPlaylist } from "./scouting-report-list";
import type { CropKeyframe } from "./crop-path";
import type { ClipDrawing } from './clip-drawing';
import type { SlowSection } from './clip-timeline';
import { parseCardSpec, type StatsCardSpec } from "./stats-card";
import { shippedStart } from "./clip-timing";
import type { SearchPlaylistRow } from "./quick-search";

// ---------------------------------------------------------------------------
// DB row types (snake_case columns from Postgres)
// ---------------------------------------------------------------------------

export interface PlaylistClipRow {
  item_type: string;
  item_id: string | null;
  match_id: string | null;
  event_id: number | null;
  position: number;
  pre_roll_offset: number;
  post_roll_offset: number;
  note: string | null;
  text_content: string | null;
  duration_seconds: number | null;
  r2_url: string | null;
  group_id: string | null;
  crop_keyframes: CropKeyframe[] | null;
  /** Drawings and slow motion on a clip (20261106100000); absent from older selects. */
  drawings?: ClipDrawing[] | null;
  slow_motion?: SlowSection[] | null;
  /** A text item's card spec (20261017200000); absent from older selects. */
  card?: unknown;
  /** When the row was added; absent from older selects. */
  created_at?: string | null;
}

export interface PlaylistShareRow {
  team_id: string;
  shared_at?: string;
}

export interface PlaylistUserShareRow {
  user_id: string;
  shared_at?: string;
  shared_by?: string;
}

export interface PlaylistRow {
  id: string;
  user_id: string;
  name: string;
  folder_id: string | null;
  team_id: string | null;
  org_id: string | null;
  /** Read only by the coach's own reads that ask for it (withKind): older databases lack the column. */
  kind?: PlaylistKind | null;
  created_at: string;
  updated_at: string;
  playlist_clips: PlaylistClipRow[];
  playlist_shares: PlaylistShareRow[];
  playlist_user_shares: PlaylistUserShareRow[];
}

/**
 * Exported for tests — the DB-row → domain mapper everything downstream consumes.
 * A row of an item type this build doesn't know (the retired 'player' cards,
 * anything newer) falls through to the clip branch and is dropped there.
 */
export function rowToPlaylist(row: PlaylistRow): Playlist {
  const items = [...(row.playlist_clips ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((c): PlaylistItem | null => {
      if (c.item_type === 'text') {
        if (!c.item_id) return null;
        // A spec this build can't draw leaves a plain text card (its fallback line).
        const card = parseCardSpec(c.card);
        return {
          type: 'text',
          id: c.item_id,
          text: c.text_content ?? '',
          durationSeconds: c.duration_seconds ?? 5,
          ...(c.group_id ? { groupId: c.group_id } : {}),
          ...(card ? { card } : {}),
        } satisfies PlaylistTextCard;
      }
      // A coach's own clip (custom_clips): item_id holds its id, as a text card's does.
      if (c.item_type === 'custom') {
        if (!c.match_id || !c.item_id) return null;
        return {
          type: 'custom',
          matchId: c.match_id,
          clipId: c.item_id,
          ...(c.pre_roll_offset !== 0 ? { preRollOffset: c.pre_roll_offset } : {}),
          ...(c.post_roll_offset !== 0 ? { postRollOffset: c.post_roll_offset } : {}),
          ...(c.note ? { note: c.note } : {}),
          ...(c.r2_url ? { r2Url: c.r2_url } : {}),
          ...(c.group_id ? { groupId: c.group_id } : {}),
          ...(c.crop_keyframes && c.crop_keyframes.length > 0 ? { cropKeyframes: c.crop_keyframes } : {}),
          ...(c.drawings && c.drawings.length > 0 ? { drawings: c.drawings } : {}),
          ...(c.slow_motion && c.slow_motion.length > 0 ? { slowMotion: c.slow_motion } : {}),
        } satisfies PlaylistCustomItem;
      }
      // Default: clip
      if (!c.match_id || c.event_id === null) return null;
      return {
        type: 'clip',
        matchId: c.match_id,
        eventId: c.event_id,
        ...(c.pre_roll_offset !== 0 ? { preRollOffset: c.pre_roll_offset } : {}),
        ...(c.post_roll_offset !== 0 ? { postRollOffset: c.post_roll_offset } : {}),
        ...(c.note ? { note: c.note } : {}),
        ...(c.r2_url ? { r2Url: c.r2_url } : {}),
        ...(c.group_id ? { groupId: c.group_id } : {}),
        ...(c.crop_keyframes && c.crop_keyframes.length > 0
          ? { cropKeyframes: c.crop_keyframes }
          : {}),
        ...(c.drawings && c.drawings.length > 0 ? { drawings: c.drawings } : {}),
        ...(c.slow_motion && c.slow_motion.length > 0 ? { slowMotion: c.slow_motion } : {}),
      } satisfies PlaylistClipItem;
    })
    .filter((x): x is PlaylistItem => x !== null);
  const teamIds = (row.playlist_shares ?? []).map((s) => s.team_id);
  const userIds = (row.playlist_user_shares ?? []).map((s) => s.user_id);

  // "Shared with me" time: prefer the direct share, since it names the sharer
  // too. Team shares only carry a timestamp, so the sharer falls back to the
  // playlist owner. Multiple rows can match (several teams) — take the newest.
  const directShareRow = (row.playlist_user_shares ?? [])[0];
  const newestTeamShare = (row.playlist_shares ?? [])
    .map((s) => s.shared_at)
    .filter((d): d is string => !!d)
    .sort()
    .pop();
  const sharedAt = directShareRow?.shared_at ?? newestTeamShare;

  // The newest clip row: when the coach last put something in (a playlist's own updated_at moves only on a rename).
  const lastAddedAt = (row.playlist_clips ?? [])
    .map((c) => c.created_at)
    .filter((d): d is string => !!d)
    .sort()
    .pop();

  return {
    id: row.id,
    name: row.name,
    items,
    ...(row.created_at ? { createdAt: row.created_at } : {}),
    ...(lastAddedAt ? { lastAddedAt } : {}),
    folderId: row.folder_id ?? undefined,
    orgId: row.org_id ?? undefined,
    teamId: row.team_id ?? undefined,
    ...(row.kind === 'report' ? { kind: 'report' as const } : {}),
    teamIds,
    userIds,
    createdBy: row.user_id,
    ...(sharedAt ? { sharedAt } : {}),
    sharedBy: directShareRow?.shared_by ?? row.user_id,
  };
}

const CLIPS_SELECT = `
  item_type,
  item_id,
  match_id,
  event_id,
  position,
  pre_roll_offset,
  post_roll_offset,
  note,
  text_content,
  duration_seconds,
  r2_url,
  group_id,
  crop_keyframes,
  drawings,
  slow_motion,
  card,
  created_at
`;

const PLAYLIST_SELECT = `
  id,
  user_id,
  name,
  folder_id,
  team_id,
  org_id,
  created_at,
  updated_at,
  playlist_clips (${CLIPS_SELECT}),
  playlist_shares (team_id, shared_at),
  playlist_user_shares (user_id, shared_at, shared_by)
`;

/** The coach's own reads that tell a report's clips from a playlist (the desktop's). */
const PLAYLIST_SELECT_WITH_KIND = `${PLAYLIST_SELECT}, kind`;

// ---------------------------------------------------------------------------
// List playlists assigned to the current user's teams (player view)
// ---------------------------------------------------------------------------

/**
 * Playlists shared with the given teams — or, with no teamIds, every team
 * share RLS exposes (the aggregated player feed).
 *
 * Resolved through playlist_shares, the real playlist<->team relation. This
 * used to filter `playlists.team_id`, a denormalized copy that setPlaylistTeams
 * only ever fills with `teamIds[0]`. That broke two ways, both verified against
 * production:
 *
 *   - A playlist shared with teams [A, B] stored only A. A player in B — but
 *     not A — never saw it, even though it was shared with their team.
 *   - `playlists.team_id` is ON DELETE SET NULL while playlist_shares is
 *     per-team CASCADE. So deleting team A nulled the column and the playlist
 *     vanished for EVERYONE, including players still in team B whose share row
 *     was intact.
 *
 * Two steps rather than one, matching getMyDirectPlaylists below: PostgREST can
 * only restrict parents by an embedded resource using an inner join, and that
 * filters the embed itself — which would strip the other teams out of
 * Playlist.teamIds, the list the share editor reads to preselect checkboxes.
 *
 * Scoping without teamIds is left to RLS, as before: playlist_shares_team_read
 * exposes only shares to the caller's own teams (plus, for an owner, their own
 * playlists' shares via playlist_shares_owner).
 */
export async function getMyTeamPlaylists(
  supabase: SupabaseClient,
  teamIds?: string[],
): Promise<Playlist[]> {
  if (teamIds && teamIds.length === 0) return [];

  // 1. Which playlists reach these teams.
  let shareQuery = supabase.from("playlist_shares").select("playlist_id");
  if (teamIds) shareQuery = shareQuery.in("team_id", teamIds);
  const { data: shareRows, error: shareError } = await shareQuery;
  if (shareError) { reportDbError("getMyTeamPlaylists shares", shareError); return []; }
  if (!shareRows || shareRows.length === 0) return [];

  // Deduped: a playlist shared with two of the caller's teams yields two rows.
  const playlistIds = [
    ...new Set(shareRows.map((r: { playlist_id: string }) => r.playlist_id)),
  ];

  // 2. Fetch them with the full payload.
  const { data, error } = await supabase
    .from("playlists")
    .select(PLAYLIST_SELECT)
    .in("id", playlistIds)
    .order("created_at", { ascending: false });
  if (error) { reportDbError("getMyTeamPlaylists", error); return []; }
  if (!data) return [];
  return (data as PlaylistRow[]).map((r) => rowToPlaylist(r));
}

// ---------------------------------------------------------------------------
// List all playlists for the current user (with items via join)
// ---------------------------------------------------------------------------

/**
 * Org scoping options shared by the own-content list functions. `orgId`
 * omitted = unfiltered (cross-org). `includeUnscoped` additionally returns
 * org_id NULL rows — pass it when querying the personal space so content
 * written by pre-org desktop clients stays visible instead of vanishing.
 */
export interface OrgScopeOpts {
  includeUnscoped?: boolean;
}

/**
 * The coach's own reads: `kind` keeps one kind (a scouting report's clips are
 * `report`, docs/scouting-reports.md), `withKind` reads each row's kind. Both
 * need the column (migration 20261127100000), so the reads players' apps
 * share leave them off.
 */
export interface OwnReadOpts extends OrgScopeOpts {
  kind?: PlaylistKind;
  withKind?: boolean;
  /** Throw when the read fails, instead of reading as no playlists (a picker that must tell the two apart). */
  throwOnError?: boolean;
}

export function applyOrgScope<T extends { eq(col: string, val: string): T; or(f: string): T }>(
  query: T,
  orgId?: string,
  opts?: OrgScopeOpts,
): T {
  if (!orgId) return query;
  return opts?.includeUnscoped
    ? query.or(`org_id.eq.${orgId},org_id.is.null`)
    : query.eq("org_id", orgId);
}

export async function listPlaylists(
  supabase: SupabaseClient,
  orgId?: string,
  opts?: OwnReadOpts,
): Promise<Playlist[]> {
  const rows = await ownPlaylistRows(supabase, orgId, opts, "listPlaylists");
  // Own playlists only (ownPlaylistRows reads user_id = uid).
  return rows.map((r) => rowToPlaylist(r));
}

/**
 * One of the caller's own playlists with its clips (the report page reads
 * its playlist this way), or null when there is none by that id. Throws when
 * the read fails, so a failure is never taken for "gone".
 */
export async function getPlaylist(supabase: SupabaseClient, id: string): Promise<Playlist | null> {
  const uid = await currentUserId(supabase);
  if (!uid) return null;
  const { data, error } = await supabase.from("playlists").select(PLAYLIST_SELECT_WITH_KIND).eq("user_id", uid).eq("id", id).maybeSingle();
  if (error) {
    reportDbError("getPlaylist", error);
    throw new Error(`Failed to load the playlist: ${error.message}`);
  }
  return data ? rowToPlaylist(data as PlaylistRow) : null;
}

/**
 * The caller's playlists in the space, id and name only (no items): enough to
 * name and scope the Reports list. Throws when the read fails.
 */
export async function listPlaylistNames(
  supabase: SupabaseClient,
  orgId?: string,
  opts?: OwnReadOpts,
): Promise<ReportListPlaylist[]> {
  const uid = await currentUserId(supabase);
  if (!uid) return [];
  // The desktop's only (Reports, a team's report): it knows the column. A report's own clips say so.
  let query = supabase.from("playlists").select("id, name, kind, created_at").eq("user_id", uid);
  if (opts?.kind) query = query.eq("kind", opts.kind);
  const { data, error } = await applyOrgScope(query, orgId, opts);
  if (error) {
    reportDbError("listPlaylistNames", error);
    throw new Error(`Failed to load playlists: ${error.message}`);
  }
  type Row = { id: string; name: string; kind?: string | null; created_at?: string | null };
  return ((data ?? []) as Row[]).map((r) => ({
    id: r.id,
    name: r.name,
    ...(r.kind === "report" ? { kind: "report" as const } : {}),
    ...(r.created_at ? { createdAt: r.created_at } : {}),
  }));
}

/**
 * The caller's playlists in the space as the search reads them
 * (lib/quick-search.ts): names, folders and dates, never their clips. Throws
 * when the read fails, so a failure is never read as no playlists.
 */
export async function listPlaylistIndex(
  supabase: SupabaseClient,
  orgId?: string,
  opts?: OrgScopeOpts,
): Promise<SearchPlaylistRow[]> {
  const uid = await currentUserId(supabase);
  if (!uid) return [];
  // The desktop's search only (it knows the column): a report's clips are found as the report, never as a playlist.
  const query = supabase.from("playlists").select("id, name, folder_id, created_at, kind").eq("user_id", uid);
  const { data, error } = await applyOrgScope(query, orgId, opts);
  if (error) {
    reportDbError("listPlaylistIndex", error);
    throw new Error(`Failed to load playlists: ${error.message}`);
  }
  type Row = { id: string; name: string; folder_id: string | null; created_at: string | null; kind?: string | null };
  return ((data ?? []) as Row[]).map((r) => ({
    id: r.id,
    name: r.name,
    folderId: r.folder_id ?? null,
    createdAt: r.created_at ?? null,
    ...(r.kind === "report" ? { kind: "report" as const } : {}),
  }));
}

// ---------------------------------------------------------------------------
// Create a new playlist (empty — items are added separately)
// ---------------------------------------------------------------------------

export async function createPlaylist(
  supabase: SupabaseClient,
  name: string,
  folderId?: string,
  orgId?: string,
  opts?: { kind?: PlaylistKind },
): Promise<Playlist> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) throw new Error("Not authenticated");

  const { data, error } = await supabase
    .from("playlists")
    .insert({
      user_id: user.id,
      name,
      folder_id: folderId ?? null,
      org_id: orgId ?? null,
      // Only a report's clips name their kind: a playlist is the column's default (and needs no column at all).
      ...(opts?.kind === "report" ? { kind: "report" } : {}),
    })
    .select()
    .single();
  if (error || !data) throw new Error(`Failed to create playlist: ${error?.message}`);
  return {
    id: data.id,
    name: data.name,
    items: [],
    folderId: data.folder_id ?? undefined,
    orgId: data.org_id ?? undefined,
    ...(opts?.kind === "report" ? { kind: "report" as const } : {}),
  };
}

// ---------------------------------------------------------------------------
// Update playlist metadata (name and/or folder assignment)
// ---------------------------------------------------------------------------

export async function updatePlaylist(
  supabase: SupabaseClient,
  id: string,
  patch: { name?: string; folderId?: string | null }
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  if ("folderId" in patch) row.folder_id = patch.folderId ?? null;
  if (Object.keys(row).length === 0) return;
  const { error } = await supabase.from("playlists").update(row).eq("id", id);
  if (error) throw new Error(`Failed to update playlist: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Delete a playlist (CASCADE removes its items automatically)
// ---------------------------------------------------------------------------

export async function deletePlaylist(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.from("playlists").delete().eq("id", id);
  if (error) throw new Error(`Failed to delete playlist: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Add clips to a playlist
// ---------------------------------------------------------------------------

/**
 * `restore`: the clips are coming back (undo of a removal), so each keeps its
 * hosted file. A plain add never carries one: the playlist cuts its own.
 */
export async function addClips(
  supabase: SupabaseClient,
  playlistId: string,
  clips: PlaylistClipItem[],
  startPosition: number,
  opts: { restore?: boolean } = {},
): Promise<void> {
  if (clips.length === 0) return;
  // One row per (match, event): a caller's stale membership snapshot, or a
  // duplicate match row, can hand the same clip to a single batch twice.
  const seen = new Set<string>();
  const rows = clips
    .filter((clip) => {
      const key = `${clip.matchId}:${clip.eventId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((clip, i) => ({
      playlist_id: playlistId,
      item_type: 'clip',
      match_id: clip.matchId,
      event_id: clip.eventId,
      position: startPosition + i,
      pre_roll_offset: clip.preRollOffset ?? 0,
      post_roll_offset: clip.postRollOffset ?? 0,
      note: clip.note ?? null,
      crop_keyframes: clip.cropKeyframes ?? null,
      drawings: clip.drawings ?? null,
      slow_motion: clip.slowMotion ?? null,
      ...(opts.restore ? { r2_url: clip.r2Url ?? null } : {}),
    }));
  // A clip already in the playlist is a no-op, not an error: every caller
  // dedupes against optimistic React state, which can never be atomic with
  // the insert, so two overlapping adds used to raise uq_playlist_clip at the
  // user. ignoreDuplicates keeps the existing row's position and offsets;
  // reorderItems reconciles order afterwards.
  const { error } = await supabase
    .from("playlist_clips")
    .upsert(rows, { onConflict: "playlist_id,match_id,event_id", ignoreDuplicates: true });
  if (error) throw new Error(`Failed to add clips: ${error.message}`);
}

/**
 * Adds a coach's own clips (custom_clips) to a playlist, as addClips adds
 * plays: one already there is left as it is. `restore` brings back a removed
 * row with its hosted file.
 */
export async function addCustomClips(
  supabase: SupabaseClient,
  playlistId: string,
  clips: PlaylistCustomItem[],
  startPosition: number,
  opts: { restore?: boolean } = {},
): Promise<void> {
  if (clips.length === 0) return;
  // The unique index on (playlist_id, item_id) is partial, which an upsert can't name: skip what is there.
  const ids = [...new Set(clips.map((c) => c.clipId))];
  const { data: present, error: readError } = await supabase
    .from("playlist_clips")
    .select("item_id")
    .eq("playlist_id", playlistId)
    .in("item_id", ids);
  if (readError) throw new Error(`Failed to add clips: ${readError.message}`);
  const have = new Set(((present ?? []) as { item_id: string | null }[]).map((r) => r.item_id));
  const seen = new Set<string>();
  const rows = clips
    .filter((c) => {
      if (have.has(c.clipId) || seen.has(c.clipId)) return false;
      seen.add(c.clipId);
      return true;
    })
    .map((clip, i) => ({
      playlist_id: playlistId,
      item_type: 'custom',
      item_id: clip.clipId,
      custom_clip_id: clip.clipId,
      match_id: clip.matchId,
      event_id: null,
      position: startPosition + i,
      pre_roll_offset: clip.preRollOffset ?? 0,
      post_roll_offset: clip.postRollOffset ?? 0,
      note: clip.note ?? null,
      crop_keyframes: clip.cropKeyframes ?? null,
      drawings: clip.drawings ?? null,
      slow_motion: clip.slowMotion ?? null,
      ...(opts.restore ? { r2_url: clip.r2Url ?? null } : {}),
    }));
  if (rows.length === 0) return;
  const { error } = await supabase.from("playlist_clips").insert(rows);
  if (error) throw new Error(`Failed to add clips: ${error.message}`);
}

/** A custom clip's own settings in one playlist (its trim, note, framing, drawings, slow motion), as updateClip for a play. */
export async function updateCustomItem(
  supabase: SupabaseClient,
  playlistId: string,
  clipId: string,
  patch: {
    preRollOffset?: number;
    postRollOffset?: number;
    note?: string | null;
    cropKeyframes?: CropKeyframe[] | null;
    drawings?: ClipDrawing[] | null;
    slowMotion?: SlowSection[] | null;
    r2Url?: string | null;
  },
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.preRollOffset !== undefined) row.pre_roll_offset = patch.preRollOffset;
  if (patch.postRollOffset !== undefined) row.post_roll_offset = patch.postRollOffset;
  if ("note" in patch) row.note = patch.note ?? null;
  if ("cropKeyframes" in patch) row.crop_keyframes = patch.cropKeyframes?.length ? patch.cropKeyframes : null;
  if ("drawings" in patch) row.drawings = patch.drawings?.length ? patch.drawings : null;
  if ("slowMotion" in patch) row.slow_motion = patch.slowMotion?.length ? patch.slowMotion : null;
  if ("r2Url" in patch) row.r2_url = patch.r2Url ?? null;
  if (Object.keys(row).length === 0) return;
  const { error } = await supabase
    .from("playlist_clips")
    .update(row)
    .eq("playlist_id", playlistId)
    .eq("item_id", clipId);
  if (error) throw new Error(`Failed to update clip: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Insert a text card into a playlist at a given position
// ---------------------------------------------------------------------------

export async function insertTextCard(
  supabase: SupabaseClient,
  playlistId: string,
  itemId: string,
  text: string,
  durationSeconds: number,
  position: number,
  card?: StatsCardSpec
): Promise<void> {
  const { error } = await supabase.from("playlist_clips").insert({
    playlist_id: playlistId,
    item_type: 'text',
    item_id: itemId,
    text_content: text,
    duration_seconds: durationSeconds,
    position,
    match_id: null,
    event_id: null,
    pre_roll_offset: 0,
    post_roll_offset: 0,
    ...(card ? { card } : {}),
  });
  if (error) throw new Error(`Failed to insert text card: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Update a text card's content, duration or stats card spec
// ---------------------------------------------------------------------------

export async function updateTextCard(
  supabase: SupabaseClient,
  playlistId: string,
  itemId: string,
  patch: { text?: string; durationSeconds?: number; card?: StatsCardSpec | null }
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.text !== undefined) row.text_content = patch.text;
  if (patch.durationSeconds !== undefined) row.duration_seconds = patch.durationSeconds;
  if (patch.card !== undefined) row.card = patch.card;
  if (Object.keys(row).length === 0) return;
  const { error } = await supabase
    .from("playlist_clips")
    .update(row)
    .eq("playlist_id", playlistId)
    .eq("item_id", itemId);
  if (error) throw new Error(`Failed to update text card: ${error.message}`);
}

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Remove specific items from a playlist
// ---------------------------------------------------------------------------

export async function removeClips(
  supabase: SupabaseClient,
  playlistId: string,
  clipKeys: Array<{ matchId: string; eventId: number }>,
  textCardIds: string[] = [],
  customClipIds: string[] = [],
): Promise<void> {
  // A custom clip's row is found by item_id, as a text card's is; the clip itself stays (custom_clips).
  const byItemId = [...textCardIds, ...customClipIds];
  if (clipKeys.length === 0 && byItemId.length === 0) return;
  await Promise.all([
    ...clipKeys.map(({ matchId, eventId }) =>
      supabase
        .from("playlist_clips")
        .delete()
        .eq("playlist_id", playlistId)
        .eq("match_id", matchId)
        .eq("event_id", eventId)
    ),
    ...(byItemId.length > 0
      ? [supabase
          .from("playlist_clips")
          .delete()
          .eq("playlist_id", playlistId)
          .in("item_id", byItemId)]
      : []),
  ]);
}

// ---------------------------------------------------------------------------
// Update item positions after a reorder / insert operation
// ---------------------------------------------------------------------------

export async function reorderItems(
  supabase: SupabaseClient,
  playlistId: string,
  items: PlaylistItem[]
): Promise<void> {
  if (items.length === 0) return;
  // group_id is intentionally sent as null (not omitted) for ungrouped items —
  // the RPC writes it unconditionally, so each reorder rewrites membership.
  const p_items = items.map((item, i) =>
    item.type === 'text'
      ? { item_type: 'text', item_id: item.id, position: i, group_id: item.groupId ?? null }
      : item.type === 'custom'
        ? { item_type: 'custom', item_id: item.clipId, position: i, group_id: item.groupId ?? null }
        : { item_type: 'clip', match_id: item.matchId, event_id: item.eventId, position: i, group_id: item.groupId ?? null }
  );
  const { error } = await supabase.rpc('reorder_playlist_items', {
    p_playlist_id: playlistId,
    p_items,
  });
  if (error) throw new Error(`Failed to reorder items: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Update a single clip's pre/post-roll offsets or note
// ---------------------------------------------------------------------------

export async function updateClip(
  supabase: SupabaseClient,
  playlistId: string,
  matchId: string,
  eventId: number,
  patch: {
    preRollOffset?: number;
    postRollOffset?: number;
    note?: string | null;
    cropKeyframes?: CropKeyframe[] | null;
    drawings?: ClipDrawing[] | null;
    slowMotion?: SlowSection[] | null;
  }
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.preRollOffset !== undefined) row.pre_roll_offset = patch.preRollOffset;
  if (patch.postRollOffset !== undefined) row.post_roll_offset = patch.postRollOffset;
  if ("note" in patch) row.note = patch.note ?? null;
  // Empty array normalizes to NULL — "no keyframes" has one representation.
  if ("cropKeyframes" in patch)
    row.crop_keyframes = patch.cropKeyframes?.length ? patch.cropKeyframes : null;
  if ("drawings" in patch) row.drawings = patch.drawings?.length ? patch.drawings : null;
  if ("slowMotion" in patch) row.slow_motion = patch.slowMotion?.length ? patch.slowMotion : null;
  if (Object.keys(row).length === 0) return;
  const { error } = await supabase
    .from("playlist_clips")
    .update(row)
    .eq("playlist_id", playlistId)
    .eq("match_id", matchId)
    .eq("event_id", eventId);
  if (error) throw new Error(`Failed to update clip: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Save the Cloudflare R2 URL for a clip after a Clip & Ship export
// ---------------------------------------------------------------------------

export async function updateClipR2Url(
  supabase: SupabaseClient,
  playlistId: string,
  matchId: string,
  eventId: number,
  r2Url: string,
): Promise<void> {
  const { error } = await supabase
    .from("playlist_clips")
    .update({ r2_url: r2Url })
    .eq("playlist_id", playlistId)
    .eq("match_id", matchId)
    .eq("event_id", eventId);
  if (error) throw new Error(`Failed to save R2 URL: ${error.message}`);
}

/**
 * Null the shipped-clip URLs for every playlist clip of a match — called when
 * its sync point changes. The uploaded MP4s were cut with the OLD sync, and
 * recipients play r2_url directly (their players have no sync logic), so
 * leaving the URLs would serve mis-cut clips forever: clipAndShip's
 * idempotency skips any clip that still carries an r2_url. Clearing makes the
 * clips temporarily missing for recipients until the coach re-uploads
 * (SharedByMe's "Upload missing clips" renders exactly the cleared set, with
 * the new sync). RLS scopes the update to the caller's own playlists.
 * Returns how many clips were cleared.
 */
export async function clearShippedClipsForMatch(
  supabase: SupabaseClient,
  matchId: string,
): Promise<number> {
  const { data, error } = await supabase
    .from("playlist_clips")
    .update({ r2_url: null })
    .eq("match_id", matchId)
    .not("r2_url", "is", null)
    .select("id");
  if (error) throw new Error(`Failed to clear shipped clips: ${error.message}`);
  return data?.length ?? 0;
}

/** One of the caller's playlist clips of a match. */
export interface OwnMatchClip {
  playlistId: string;
  playlistName: string;
  clip: PlaylistClipItem;
}

/**
 * The caller's own playlist clips of a match that a sync change can affect:
 * those already shared (an r2_url, cut with the old sync) and those with a
 * vertical pan (keyframes in absolute video seconds). Own playlists only,
 * since only the owner can rewrite them.
 */
export async function listOwnClipsForMatch(supabase: SupabaseClient, matchId: string): Promise<OwnMatchClip[]> {
  const uid = await currentUserId(supabase);
  if (!uid) return [];
  const { data, error } = await supabase
    .from("playlist_clips")
    .select(
      "playlist_id, match_id, event_id, pre_roll_offset, post_roll_offset, r2_url, crop_keyframes, playlists!inner(name, user_id)",
    )
    .eq("match_id", matchId)
    .eq("playlists.user_id", uid)
    // A play's rows: a coach's own clip follows a sync by its anchor (listOwnCustomRowsForMatch).
    .not("event_id", "is", null)
    .or("r2_url.not.is.null,crop_keyframes.not.is.null");
  if (error) throw new Error(`Failed to list clips of the game: ${error.message}`);
  type Row = {
    playlist_id: string;
    match_id: string;
    event_id: number;
    pre_roll_offset: number | string | null;
    post_roll_offset: number | string | null;
    r2_url: string | null;
    crop_keyframes: CropKeyframe[] | null;
    playlists: { name: string } | { name: string }[];
  };
  return ((data ?? []) as unknown as Row[]).map((r) => {
    const pl = Array.isArray(r.playlists) ? r.playlists[0] : r.playlists;
    const pre = Number(r.pre_roll_offset ?? 0);
    const post = Number(r.post_roll_offset ?? 0);
    const clip: PlaylistClipItem = {
      type: "clip",
      matchId: r.match_id,
      eventId: r.event_id,
      ...(pre ? { preRollOffset: pre } : {}),
      ...(post ? { postRollOffset: post } : {}),
      ...(r.r2_url ? { r2Url: r.r2_url } : {}),
      ...(r.crop_keyframes && r.crop_keyframes.length > 0 ? { cropKeyframes: r.crop_keyframes } : {}),
    };
    return {
      playlistId: r.playlist_id,
      playlistName: pl?.name ?? "",
      clip,
    };
  });
}

/**
 * A coach's own clip changed its range (docs/custom-clips.md): every shared file cut from it shows the old stretch,
 * so each is let go (r2_url cleared) on the caller's own playlists. Returns the playlists that held one, to send
 * again.
 */
export async function clearShippedCustomClip(supabase: SupabaseClient, clipId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("playlist_clips")
    .update({ r2_url: null })
    .eq("custom_clip_id", clipId)
    .not("r2_url", "is", null)
    .select("playlist_id");
  if (error) throw new Error(`Failed to clear the clip's shared files: ${error.message}`);
  return [...new Set(((data ?? []) as { playlist_id: string }[]).map((r) => r.playlist_id))];
}

/** One of the caller's own playlist rows of a coach's own clip of a match (docs/custom-clips.md). */
export interface OwnCustomRow {
  playlistId: string;
  playlistName: string;
  item: PlaylistCustomItem;
}

/**
 * The caller's own playlist rows of their custom clips of a match that a sync change can affect: shared ones (an
 * r2_url, cut where the clip was) and those with a vertical pan. Own playlists only.
 */
export async function listOwnCustomRowsForMatch(supabase: SupabaseClient, matchId: string): Promise<OwnCustomRow[]> {
  const uid = await currentUserId(supabase);
  if (!uid) return [];
  const { data, error } = await supabase
    .from("playlist_clips")
    .select("playlist_id, match_id, item_id, pre_roll_offset, post_roll_offset, r2_url, crop_keyframes, playlists!inner(name, user_id)")
    .eq("match_id", matchId)
    .eq("item_type", "custom")
    .eq("playlists.user_id", uid)
    .or("r2_url.not.is.null,crop_keyframes.not.is.null");
  if (error) throw new Error(`Failed to list custom clips of the game: ${error.message}`);
  type Row = {
    playlist_id: string;
    match_id: string;
    item_id: string;
    pre_roll_offset: number | string | null;
    post_roll_offset: number | string | null;
    r2_url: string | null;
    crop_keyframes: CropKeyframe[] | null;
    playlists: { name: string } | { name: string }[];
  };
  return ((data ?? []) as unknown as Row[]).map((r) => {
    const pl = Array.isArray(r.playlists) ? r.playlists[0] : r.playlists;
    const pre = Number(r.pre_roll_offset ?? 0);
    const post = Number(r.post_roll_offset ?? 0);
    return {
      playlistId: r.playlist_id,
      playlistName: pl?.name ?? "",
      item: {
        type: "custom",
        matchId: r.match_id,
        clipId: r.item_id,
        ...(pre ? { preRollOffset: pre } : {}),
        ...(post ? { postRollOffset: post } : {}),
        ...(r.r2_url ? { r2Url: r.r2_url } : {}),
        ...(r.crop_keyframes && r.crop_keyframes.length > 0 ? { cropKeyframes: r.crop_keyframes } : {}),
      },
    };
  });
}

/**
 * Swap a clip's shipped URL for a re-cut, only while it still holds the URL
 * being replaced: a trim (which clears it) or another upload made meanwhile
 * wins. Returns whether the swap happened.
 */
export async function replaceClipR2Url(
  supabase: SupabaseClient,
  playlistId: string,
  matchId: string,
  eventId: number,
  r2Url: string,
  previousUrl: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("playlist_clips")
    .update({ r2_url: r2Url })
    .eq("playlist_id", playlistId)
    .eq("match_id", matchId)
    .eq("event_id", eventId)
    .eq("r2_url", previousUrl)
    .select("id");
  if (error) throw new Error(`Failed to save R2 URL: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

/**
 * A coach's own clip's row takes a new file only while it still has the one
 * the cut was made over (`previousUrl`; null: still none), as replaceClipR2Url
 * does for a play: a re-cut that finishes after a trim or a newer send leaves
 * that newer state standing. True when the row took it.
 */
export async function replaceCustomItemR2Url(
  supabase: SupabaseClient,
  playlistId: string,
  clipId: string,
  r2Url: string,
  previousUrl: string | null,
): Promise<boolean> {
  const query = supabase
    .from("playlist_clips")
    .update({ r2_url: r2Url })
    .eq("playlist_id", playlistId)
    .eq("item_id", clipId);
  const { data, error } = await (previousUrl === null ? query.is("r2_url", null) : query.eq("r2_url", previousUrl)).select("id");
  if (error) throw new Error(`Failed to save R2 URL: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

/**
 * After a sync change, null the shipped URLs of a match's clips whose key
 * can't say where they were cut (minted before clipShipKey's `_s` segment):
 * nothing can tell whether they moved, so they stop being served until the
 * coach re-uploads. Keys with a start are compared and re-cut instead. RLS
 * scopes the update to the caller's own playlists. Returns how many.
 */
export async function clearLegacyShippedClipsForMatch(supabase: SupabaseClient, matchId: string): Promise<number> {
  const { data, error } = await supabase
    .from("playlist_clips")
    .select("id, r2_url")
    .eq("match_id", matchId)
    .not("r2_url", "is", null);
  if (error) throw new Error(`Failed to read shipped clips: ${error.message}`);
  const ids = ((data ?? []) as { id: string; r2_url: string }[])
    .filter((r) => shippedStart(r.r2_url) === null)
    .map((r) => r.id);
  if (ids.length === 0) return 0;
  const { data: cleared, error: clearError } = await supabase
    .from("playlist_clips")
    .update({ r2_url: null })
    .in("id", ids)
    .select("id");
  if (clearError) throw new Error(`Failed to clear shipped clips: ${clearError.message}`);
  return cleared?.length ?? 0;
}

/**
 * Null one playlist clip's shipped URL: the clip was trimmed, so the uploaded
 * MP4 is the old cut (same reasoning as clearShippedClipsForMatch). With
 * `onlyIfUrl` the clear applies only while that URL is still the stored one,
 * so it can never wipe a newer upload that landed first.
 */
export async function clearShippedClip(
  supabase: SupabaseClient,
  playlistId: string,
  matchId: string,
  eventId: number,
  onlyIfUrl?: string,
): Promise<void> {
  let query = supabase
    .from("playlist_clips")
    .update({ r2_url: null })
    .eq("playlist_id", playlistId)
    .eq("match_id", matchId)
    .eq("event_id", eventId);
  if (onlyIfUrl !== undefined) query = query.eq("r2_url", onlyIfUrl);
  const { error } = await query;
  if (error) throw new Error(`Failed to clear the shipped clip: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Assign (or unassign) a playlist to a team (legacy single-team — kept for
// backward compat; prefer setPlaylistTeams for new code)
// ---------------------------------------------------------------------------

export async function assignPlaylistToTeam(
  supabase: SupabaseClient,
  playlistId: string,
  teamId: string | null
): Promise<void> {
  const { error } = await supabase
    .from("playlists")
    .update({ team_id: teamId })
    .eq("id", playlistId);
  if (error) throw new Error(`Failed to assign playlist to team: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Set the full list of teams a playlist is shared with (upsert + delete diff)
// Also keeps the legacy team_id column in sync for backward compat.
// ---------------------------------------------------------------------------

export async function setPlaylistTeams(
  supabase: SupabaseClient,
  playlistId: string,
  teamIds: string[]
): Promise<void> {
  // 1. Delete existing shares not in the new list
  let delQuery = supabase.from("playlist_shares").delete().eq("playlist_id", playlistId);
  if (teamIds.length > 0) {
    delQuery = delQuery.not("team_id", "in", `(${teamIds.join(",")})`);
  }
  const { error: delError } = await delQuery;
  if (delError) throw new Error(`Failed to remove shares: ${delError.message}`);

  // 2. Upsert new shares
  if (teamIds.length > 0) {
    const rows = teamIds.map((team_id) => ({ playlist_id: playlistId, team_id }));
    const { error: upsertError } = await supabase
      .from("playlist_shares")
      .upsert(rows, { onConflict: "playlist_id,team_id" });
    if (upsertError) {
      if (upsertError.message.includes("license_locked"))
        throw new Error(
          "This organization's license has expired — sharing is paused until it's renewed."
        );
      throw new Error(`Failed to upsert shares: ${upsertError.message}`);
    }
  }

  // 3. Keep legacy team_id in sync (first team, or null)
  const { error: syncError } = await supabase
    .from("playlists")
    .update({ team_id: teamIds[0] ?? null })
    .eq("id", playlistId);
  if (syncError) throw new Error(`Failed to sync team_id: ${syncError.message}`);
}

// ---------------------------------------------------------------------------
// Set the full list of individual users a playlist is directly shared with
// ---------------------------------------------------------------------------

export async function setPlaylistUsers(
  supabase: SupabaseClient,
  playlistId: string,
  userIds: string[]
): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  // 1. Delete existing shares not in the new list
  let delQuery = supabase.from("playlist_user_shares").delete().eq("playlist_id", playlistId);
  if (userIds.length > 0) {
    delQuery = delQuery.not("user_id", "in", `(${userIds.join(",")})`);
  }
  const { error: delError } = await delQuery;
  if (delError) throw new Error(`Failed to remove user shares: ${delError.message}`);

  // 2. Upsert new shares
  if (userIds.length > 0) {
    const rows = userIds.map((uid) => ({
      playlist_id: playlistId,
      user_id: uid,
      shared_by: user.id,
    }));
    const { error: upsertError } = await supabase
      .from("playlist_user_shares")
      .upsert(rows, { onConflict: "playlist_id,user_id" });
    if (upsertError) {
      // The licence lock covers direct shares too (20260929100000), not just
      // team shares — same wording as setPlaylistTeams.
      if (upsertError.message.includes("license_locked"))
        throw new Error(
          "This organization's license has expired — sharing is paused until it's renewed."
        );
      throw new Error(`Failed to upsert user shares: ${upsertError.message}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Get playlists directly shared with the current user (receiver view)
// ---------------------------------------------------------------------------

/**
 * The space a playlist belongs to, for opening one from a link or a
 * notification while another space is open. Null when the caller can't read
 * it (RLS), it is gone, or the read failed.
 */
export async function getPlaylistOrgId(supabase: SupabaseClient, playlistId: string): Promise<string | null> {
  const { data, error } = await supabase.from("playlists").select("org_id").eq("id", playlistId).maybeSingle();
  if (error) { reportDbError("getPlaylistOrgId", error); return null; }
  return (data as { org_id: string | null } | null)?.org_id ?? null;
}

/** One space's view of direct shares (a coach's or staff member's feed). */
export interface DirectShareScope {
  /** The active space: its playlists carry this org_id. */
  orgId: string;
  /** The caller's teams there: playlists from before spaces (no org_id) still match through their legacy team_id. */
  teamIds: string[];
}

/**
 * Playlists shared straight to the current user. With a scope, only the
 * active space's (a coach's view); without one, every direct share RLS
 * permits (the player's feed across clubs).
 *
 * The scope goes by the playlist's org_id. It used to go by the legacy
 * `playlists.team_id`, which setPlaylistTeams keeps as `teamIds[0] ?? null`:
 * unsharing a playlist from its team and sharing it directly to a player
 * nulled the column, and the playlist vanished from every scoped view (the
 * desktop's My playlists, the coach views on web and mobile) while the
 * player's feeds still showed it. Same flaw getMyTeamPlaylists was rewritten
 * for, above.
 */
export async function getMyDirectPlaylists(
  supabase: SupabaseClient,
  scope?: DirectShareScope,
): Promise<Playlist[]> {
  const uid = await currentUserId(supabase);
  if (!uid) return [];

  // 1. Get playlist IDs shared with current user (recipient rows only)
  const { data: shareRows, error: shareError } = await supabase
    .from("playlist_user_shares")
    .select("playlist_id")
    .eq("user_id", uid);
  if (shareError) { reportDbError("getMyDirectPlaylists shares", shareError); return []; }
  if (!shareRows || shareRows.length === 0) return [];

  const playlistIds = shareRows.map((r: { playlist_id: string }) => r.playlist_id);

  // 2. Fetch those playlists, in the scoped space when there is one.
  let query = supabase
    .from("playlists")
    .select(PLAYLIST_SELECT)
    .in("id", playlistIds)
    .order("created_at", { ascending: false });
  if (scope) {
    query =
      scope.teamIds.length > 0
        ? query.or(`org_id.eq.${scope.orgId},and(org_id.is.null,team_id.in.(${scope.teamIds.join(",")}))`)
        : query.eq("org_id", scope.orgId);
  }
  const { data, error } = await query;
  if (error) { reportDbError("getMyDirectPlaylists playlists", error); return []; }
  if (!data) return [];

  return (data as PlaylistRow[]).map((row) => ({
    ...rowToPlaylist(row),
    directShare: true,
  }));
}

// ---------------------------------------------------------------------------
// Get playlists the current user has shared out to individual players (sender view)
// ---------------------------------------------------------------------------

export async function getMySharedOutPlaylists(
  supabase: SupabaseClient,
  teamIds?: string[],
): Promise<Playlist[]> {
  const uid = await currentUserId(supabase);
  if (!uid) return [];
  if (teamIds && teamIds.length === 0) return [];

  const { data: shareRows, error: shareError } = await supabase
    .from("playlist_user_shares")
    .select("playlist_id")
    .eq("shared_by", uid);
  if (shareError) { reportDbError("getMySharedOutPlaylists", shareError); return []; }
  if (!shareRows || shareRows.length === 0) return [];

  const playlistIds = [...new Set(shareRows.map((r: { playlist_id: string }) => r.playlist_id))];

  let query = supabase
    .from("playlists")
    .select(PLAYLIST_SELECT)
    .in("id", playlistIds)
    .order("created_at", { ascending: false });
  if (teamIds) query = query.in("team_id", teamIds);
  const { data, error } = await query;
  if (error) { reportDbError("getMySharedOutPlaylists playlists", error); return []; }
  if (!data) return [];
  return (data as PlaylistRow[]).map((r) => rowToPlaylist(r));
}

// ---------------------------------------------------------------------------
// Coach dashboard: playlists I OWN that are shared, with non-lossy share info
// ---------------------------------------------------------------------------

export interface SharedPlaylist extends Playlist {
  /** Every team share with its timestamp (rowToPlaylist collapses these). */
  teamShares: { teamId: string; sharedAt: string | null }[];
  /** Every direct recipient with their timestamp. */
  userShares: { userId: string; sharedAt: string | null }[];
}

/**
 * Playlists the current user owns that reach at least one team or person.
 *
 * This — not getMySharedOutPlaylists — is the dashboard's base: that
 * function only finds playlists with direct-user shares, so a playlist
 * shared solely to a team never appears in it. Owner scoping also matches
 * what clip_views_owner_read lets the caller read about recipients.
 */
export async function getMySharedPlaylists(
  supabase: SupabaseClient,
  orgId?: string,
  opts?: OrgScopeOpts,
): Promise<SharedPlaylist[]> {
  const rows = await ownPlaylistRows(supabase, orgId, opts, "getMySharedPlaylists");
  return sharedFromRows(rows);
}

/**
 * listPlaylists and getMySharedPlaylists from ONE read: the same rows feed
 * both, so a page that needs the list and the shared-by-me dashboard (Home)
 * reads the playlists once instead of twice.
 */
export async function listOwnPlaylistsAndShared(
  supabase: SupabaseClient,
  orgId?: string,
  opts?: OwnReadOpts,
): Promise<{ playlists: Playlist[]; shared: SharedPlaylist[] }> {
  const rows = await ownPlaylistRows(supabase, orgId, opts, "listOwnPlaylistsAndShared");
  return { playlists: rows.map((r) => rowToPlaylist(r)), shared: sharedFromRows(rows) };
}

/**
 * Whether the caller owns a playlist shared with a team or a person, in any
 * space: the getting-started checklist's last step. Two head-only counts
 * instead of every playlist with every clip.
 */
export async function hasSharedAnyPlaylist(supabase: SupabaseClient): Promise<boolean> {
  const uid = await currentUserId(supabase);
  if (!uid) return false;
  const [teams, people] = await Promise.all([
    supabase.from("playlists").select("id, playlist_shares!inner(team_id)", { count: "exact", head: true }).eq("user_id", uid),
    supabase.from("playlists").select("id, playlist_user_shares!inner(user_id)", { count: "exact", head: true }).eq("user_id", uid),
  ]);
  if (teams.error) reportDbError("hasSharedAnyPlaylist", teams.error);
  if (people.error) reportDbError("hasSharedAnyPlaylist", people.error);
  return (teams.count ?? 0) > 0 || (people.count ?? 0) > 0;
}

/** The caller's own playlists in a space, newest first; [] when signed out or on a failed read (reported). */
async function ownPlaylistRows(
  supabase: SupabaseClient,
  orgId: string | undefined,
  opts: OwnReadOpts | undefined,
  label: string,
): Promise<PlaylistRow[]> {
  const uid = await currentUserId(supabase);
  if (!uid) return [];
  let query = supabase
    .from("playlists")
    .select(opts?.withKind || opts?.kind ? PLAYLIST_SELECT_WITH_KIND : PLAYLIST_SELECT)
    .eq("user_id", uid);
  if (opts?.kind) query = query.eq("kind", opts.kind);
  const { data, error } = await applyOrgScope(query, orgId, opts)
    .order("created_at", { ascending: false });
  if (error) {
    reportDbError(label, error);
    if (opts?.throwOnError) throw new Error(`Failed to load your playlists: ${error.message}`);
    return [];
  }
  // The select is built from two strings, past what supabase-js's types can parse.
  return (data ?? []) as unknown as PlaylistRow[];
}

function sharedFromRows(rows: PlaylistRow[]): SharedPlaylist[] {
  return rows
    .filter((row) => (row.playlist_shares ?? []).length > 0 || (row.playlist_user_shares ?? []).length > 0)
    .map((row) => ({
      ...rowToPlaylist(row),
      teamShares: (row.playlist_shares ?? []).map((s) => ({
        teamId: s.team_id,
        sharedAt: s.shared_at ?? null,
      })),
      userShares: (row.playlist_user_shares ?? []).map((s) => ({
        userId: s.user_id,
        sharedAt: s.shared_at ?? null,
      })),
    }));
}

/**
 * Deliver notifications for share rows created before the playlist had any
 * uploaded clips ("pending" shares — the ship-before-notify rule keeps them
 * silent at insert). The desktop calls this after every successful upload
 * run. Idempotent: each share row notifies exactly once, and the server
 * refuses to deliver onto a playlist that still has no shipped clips.
 *
 * Throws user-facing messages (reminders-db style) — though callers treat
 * this as best-effort and usually swallow.
 */
export async function notifyPendingPlaylistShares(
  supabase: SupabaseClient,
  playlistId: string,
): Promise<void> {
  const { error } = await supabase.rpc("notify_pending_playlist_shares", {
    p_playlist_id: playlistId,
  });
  if (error) {
    if (error.message.includes("not_owner"))
      throw new Error("Only the playlist owner can notify recipients.");
    throw new Error(`Failed to notify recipients: ${error.message}`);
  }
}
