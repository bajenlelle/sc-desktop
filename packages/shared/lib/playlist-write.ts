/**
 * How a playlist's rows reach the server. The editor shows a change at once
 * and saves it through writePlaylistItems: what left is deleted, what came
 * (back) is put in with its settings and hosted file, then the order and the
 * groups are saved for the whole list. appendClips adds clips a coach picked
 * for a playlist that may already hold some of them. Pure orchestration over
 * playlists-db, so any host (the desktop, a script, an agent) writes the same
 * way.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlaylistClipItem, PlaylistCustomItem, PlaylistItem } from "../types/match";
import { isVideoItem } from "../types/match";
import { itemKey } from "./playlist-edits";
import { itemsDiff, type ItemsDiff } from "./playlist-history";
import { addClips, addCustomClips, clearShippedClip, insertTextCard, removeClips, reorderItems, updateClip } from "./playlists-db";

/**
 * Brings the server from `from` to `to`: rows deleted, rows put back with
 * their settings and hosted files, then the order and the groups. Returns
 * what changed.
 */
export async function writePlaylistItems(
  sb: SupabaseClient,
  playlistId: string,
  from: readonly PlaylistItem[],
  to: readonly PlaylistItem[],
): Promise<ItemsDiff> {
  const d = itemsDiff(from, to);
  if (d.removedClips.length > 0 || d.removedTextIds.length > 0 || d.removedCustomIds.length > 0) {
    await removeClips(sb, playlistId, d.removedClips, d.removedTextIds, d.removedCustomIds);
  }
  if (d.addedClips.length > 0) await addClips(sb, playlistId, d.addedClips, 0, { restore: true });
  if (d.addedCustom.length > 0) await addCustomClips(sb, playlistId, d.addedCustom, 0, { restore: true });
  for (const t of d.addedText) await insertTextCard(sb, playlistId, t.id, t.text, t.durationSeconds, 0, t.card);
  await reorderItems(sb, playlistId, to as PlaylistItem[]);
  return d;
}

/**
 * Adds clips to the end of a playlist: a clip it already holds, or one given
 * twice, is added once; copies never carry group membership into the target.
 * Returns the clips that were added.
 */
export async function appendClips<T extends PlaylistClipItem | PlaylistCustomItem>(
  sb: SupabaseClient,
  playlist: { id: string; items: readonly PlaylistItem[] },
  clips: readonly T[],
): Promise<T[]> {
  const present = new Set(playlist.items.filter(isVideoItem).map(itemKey));
  const fresh: T[] = [];
  for (const c of clips) {
    const key = itemKey(c);
    if (present.has(key)) continue;
    present.add(key);
    const { groupId: _g, ...clean } = c;
    fresh.push(clean as T);
  }
  if (fresh.length === 0) return [];
  // Plays first, then custom clips, each in the order given, after what is there.
  const plays = fresh.filter((c): c is T & PlaylistClipItem => c.type === "clip");
  const custom = fresh.filter((c): c is T & PlaylistCustomItem => c.type === "custom");
  await addClips(sb, playlist.id, plays, playlist.items.length);
  await addCustomClips(sb, playlist.id, custom, playlist.items.length + plays.length);
  return fresh;
}

export interface ClipLengthResult {
  /** "retired": the shipped cut's URL was cleared; "kept": that clear failed (the length is saved anyway); "none": nothing was shipped. */
  shippedCut: "none" | "retired" | "kept";
  error?: unknown;
}

/**
 * Saves a clip's own length (its offsets). An upload recipients already have
 * was cut at the old length, so it is retired: its URL cleared, only while it
 * is still the stored one (a newer upload is never wiped). The caller ships
 * the playlist again. Throws when the save itself fails.
 */
export async function changeClipLength(
  sb: SupabaseClient,
  playlistId: string,
  clip: PlaylistClipItem,
  pre: number,
  post: number,
): Promise<ClipLengthResult> {
  await updateClip(sb, playlistId, clip.matchId, clip.eventId, { preRollOffset: pre, postRollOffset: post });
  if (!clip.r2Url) return { shippedCut: "none" };
  try {
    await clearShippedClip(sb, playlistId, clip.matchId, clip.eventId, clip.r2Url);
    return { shippedCut: "retired" };
  } catch (error) {
    return { shippedCut: "kept", error };
  }
}
