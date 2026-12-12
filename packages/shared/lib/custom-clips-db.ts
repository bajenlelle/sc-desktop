/**
 * Database operations for the `custom_clips` table (20261215100000): a
 * coach's own clips of any stretch of a game. The shape and its rules are
 * custom-clip.ts; docs/custom-clips.md says what they are for.
 *
 * A coach reads and writes their own (one space at a time); anyone else
 * reads a clip only through a playlist that holds it (listCustomClipsByIds).
 * Each function accepts a SupabaseClient so this module is isomorphic.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CUSTOM_CLIP_MAX_SECONDS,
  CUSTOM_CLIP_MIN_SECONDS,
  CUSTOM_CLIP_NAME_MAX,
  normalizePeople,
  type CustomClip,
  type CustomClipPerson,
} from "./custom-clip";
import { reportDbError } from "./report";

interface CustomClipRow {
  id: string;
  user_id: string;
  org_id: string | null;
  match_id: string;
  start_s: number | string;
  end_s: number | string;
  anchor_event_id: number | string | null;
  anchor_at: number | string | null;
  anchor_is_key: boolean | null;
  edges_set: boolean | null;
  name: string | null;
  players: unknown;
  created_at: string;
  updated_at: string;
}

const COLUMNS = "id, user_id, org_id, match_id, start_s, end_s, anchor_event_id, anchor_at, anchor_is_key, edges_set, name, players, created_at, updated_at";

/** PostgREST's and Postgres's "no such table": a database the migration hasn't reached. */
const MISSING_TABLE = new Set(["PGRST205", "42P01"]);

const num = (v: number | string | null): number | null => (v === null ? null : Number(v));

/** Exported for tests: the row as a clip. Null when its range can't be read. */
export function rowToCustomClip(r: CustomClipRow): CustomClip | null {
  const start = Number(r.start_s);
  const end = Number(r.end_s);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const anchorEventId = num(r.anchor_event_id);
  const anchorAt = num(r.anchor_at);
  const anchored = anchorEventId !== null && anchorAt !== null && Number.isFinite(anchorEventId) && Number.isFinite(anchorAt);
  return {
    id: r.id,
    userId: r.user_id,
    orgId: r.org_id,
    matchId: r.match_id,
    start,
    end,
    anchorEventId: anchored ? anchorEventId : null,
    anchorAt: anchored ? anchorAt : null,
    anchorIsKey: anchored && r.anchor_is_key === true,
    edgesSet: r.edges_set === true,
    name: r.name,
    players: normalizePeople(r.players),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const toClips = (rows: unknown): CustomClip[] =>
  ((rows ?? []) as CustomClipRow[]).map(rowToCustomClip).filter((c): c is CustomClip => c !== null);

/** The coach's own clips on these games in this space, by start. Empty on a database without the table. */
export async function listCustomClips(supabase: SupabaseClient, orgId: string, matchIds: readonly string[]): Promise<CustomClip[]> {
  if (matchIds.length === 0) return [];
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await supabase
    .from("custom_clips")
    .select(COLUMNS)
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .in("match_id", [...matchIds])
    .order("start_s", { ascending: true });
  if (error) {
    if (!MISSING_TABLE.has(error.code)) reportDbError("listCustomClips", error);
    return [];
  }
  return toClips(data);
}

/**
 * Clips by id, as RLS lets the caller see them: their own, and those in a
 * playlist they can read (a player's watch list). Missing ids are left out.
 */
export async function listCustomClipsByIds(supabase: SupabaseClient, ids: readonly string[]): Promise<CustomClip[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const out: CustomClip[] = [];
  // PostgREST puts `in` lists in the URL: keep each request short.
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await supabase.from("custom_clips").select(COLUMNS).in("id", unique.slice(i, i + 100));
    if (error) {
      if (!MISSING_TABLE.has(error.code)) reportDbError("listCustomClipsByIds", error);
      return out;
    }
    out.push(...toClips(data));
  }
  return out;
}

/** What a new clip is made of; the anchor comes from custom-clip.ts anchorFor. */
export interface NewCustomClip {
  /** Set by the caller (crypto.randomUUID()) so an undo can name it before the server answers. */
  id: string;
  orgId: string;
  matchId: string;
  start: number;
  end: number;
  anchorEventId: number | null;
  anchorAt: number | null;
  anchorIsKey?: boolean;
  /** The coach set its edges by hand: it stays put when the sync changes (custom-clip.ts customClipWindow). */
  edgesSet?: boolean;
  name?: string | null;
  players?: CustomClipPerson[];
}

/** Throws Error("invalid_range") for a range the table refuses (under a second, over ten minutes). */
function checkRange(start: number, end: number): void {
  const length = end - start;
  if (!(start >= 0) || !(length >= CUSTOM_CLIP_MIN_SECONDS) || length > CUSTOM_CLIP_MAX_SECONDS) throw new Error("invalid_range");
}

const cleanName = (name: string | null | undefined): string | null => {
  const t = (name ?? "").trim().slice(0, CUSTOM_CLIP_NAME_MAX);
  return t.length > 0 ? t : null;
};

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Saves a new clip. Throws on a range the table refuses or when the database does. */
export async function createCustomClip(supabase: SupabaseClient, clip: NewCustomClip): Promise<CustomClip> {
  checkRange(clip.start, clip.end);
  const { data: { user }, error: authErr } = await supabase.auth.getUser();
  if (authErr || !user) throw new Error("Not authenticated");
  const { data, error } = await supabase
    .from("custom_clips")
    .insert({
      id: clip.id,
      user_id: user.id,
      org_id: clip.orgId,
      match_id: clip.matchId,
      start_s: round3(clip.start),
      end_s: round3(clip.end),
      anchor_event_id: clip.anchorEventId,
      anchor_at: clip.anchorAt,
      anchor_is_key: clip.anchorIsKey ?? false,
      edges_set: clip.edgesSet ?? false,
      name: cleanName(clip.name),
      players: clip.players ?? [],
    })
    .select(COLUMNS)
    .single();
  if (error || !data) throw new Error(`Failed to save the clip: ${error?.message}`);
  const saved = rowToCustomClip(data as CustomClipRow);
  if (!saved) throw new Error("Failed to save the clip: unreadable row");
  return saved;
}

/** What can change on a clip: its range (with the anchor that goes with it), its name, who is in it. */
export interface CustomClipChange {
  start?: number;
  end?: number;
  anchorEventId?: number | null;
  anchorAt?: number | null;
  anchorIsKey?: boolean;
  edgesSet?: boolean;
  name?: string | null;
  players?: CustomClipPerson[];
}

/** Saves a change to the coach's own clip. Throws on a range the table refuses or when the database does. */
export async function updateCustomClip(supabase: SupabaseClient, clip: Pick<CustomClip, "id" | "start" | "end">, change: CustomClipChange): Promise<CustomClip> {
  const start = change.start ?? clip.start;
  const end = change.end ?? clip.end;
  checkRange(start, end);
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (change.start !== undefined) patch.start_s = round3(change.start);
  if (change.end !== undefined) patch.end_s = round3(change.end);
  if (change.anchorEventId !== undefined) patch.anchor_event_id = change.anchorEventId;
  if (change.anchorAt !== undefined) patch.anchor_at = change.anchorAt;
  if (change.anchorIsKey !== undefined) patch.anchor_is_key = change.anchorIsKey;
  if (change.edgesSet !== undefined) patch.edges_set = change.edgesSet;
  if (change.name !== undefined) patch.name = cleanName(change.name);
  if (change.players !== undefined) patch.players = change.players;
  const { data, error } = await supabase.from("custom_clips").update(patch).eq("id", clip.id).select(COLUMNS).single();
  if (error || !data) throw new Error(`Failed to save the clip: ${error?.message}`);
  const saved = rowToCustomClip(data as CustomClipRow);
  if (!saved) throw new Error("Failed to save the clip: unreadable row");
  return saved;
}

/** Deletes the coach's own clip; its playlist rows, labels and watched marks go with it (on delete cascade). */
export async function deleteCustomClip(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.from("custom_clips").delete().eq("id", id);
  if (error) throw new Error(`Failed to delete the clip: ${error.message}`);
}
