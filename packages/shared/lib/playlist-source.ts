/**
 * Clips from a playlist, for a report's Add clips (docs/scouting-reports.md,
 * "Adding clips"): the coach builds a playlist in the game view, opens a report
 * and goes through those clips. Which playlists are offered, which one opens by
 * itself, and how a picked clip carries what the coach did to it there (trim,
 * note, drawings, slow motion, pans) into the report. Pure.
 */
import type { Playlist, PlaylistClipItem, PlaylistCustomItem, PlaylistItem } from '../types/match';
import { isReportClips, isVideoItem } from '../types/match';
import { itemKey } from './playlist-edits';

type VideoItem = PlaylistClipItem | PlaylistCustomItem;

/** A playlist as the source list shows it. */
export interface SourcePlaylist {
  playlist: Playlist;
  /** Its clips (plays and the coach's own), text cards left out. */
  clips: number;
  /** The games its clips come from, in the order they first appear. */
  gameIds: string[];
  /** When the coach last put a clip in, else when it was made; null when the read had neither. */
  activeAt: string | null;
}

/** A playlist opens by itself when a clip went into it this recently: "I just made it in the game view". */
export const RECENT_PLAYLIST_MS = 2 * 60 * 60 * 1000;

function activeAt(p: Playlist): string | null {
  return p.lastAddedAt ?? p.createdAt ?? null;
}

/**
 * The playlists a report can take clips from: the coach's own in the space,
 * not reports (their own clips, kind 'report'), not empty ones, the one last
 * put into first (then by name).
 */
export function sourcePlaylists(playlists: readonly Playlist[], exceptId?: string): SourcePlaylist[] {
  const out: SourcePlaylist[] = [];
  for (const p of playlists) {
    if (isReportClips(p) || p.id === exceptId) continue;
    const videos = p.items.filter(isVideoItem);
    if (videos.length === 0) continue;
    out.push({ playlist: p, clips: videos.length, gameIds: [...new Set(videos.map((c) => c.matchId))], activeAt: activeAt(p) });
  }
  const t = (s: SourcePlaylist) => (s.activeAt ? Date.parse(s.activeAt) || 0 : 0);
  return out.sort((a, b) => t(b) - t(a) || a.playlist.name.localeCompare(b.playlist.name));
}

/** The playlist that opens by itself: the newest one put into within RECENT_PLAYLIST_MS, else none. */
export function recentSourcePlaylist(rows: readonly SourcePlaylist[], now: number = Date.now()): SourcePlaylist | null {
  const first = rows[0];
  if (!first?.activeAt) return null;
  const at = Date.parse(first.activeAt);
  return !Number.isNaN(at) && now - at <= RECENT_PLAYLIST_MS ? first : null;
}

/** A name as search compares it: lower case, accents off ("Fryshuset Ö" finds "fryshuset o"). */
function folded(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * The playlists whose name has every word typed, in any order and case, accents ignored; all of them for
 * an empty query. Keeps the order given (the one last put into first).
 */
export function searchSourcePlaylists<T extends Pick<SourcePlaylist, 'playlist'>>(rows: readonly T[], query: string): T[] {
  const words = folded(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...rows];
  return rows.filter((r) => {
    const name = folded(r.playlist.name);
    return words.every((w) => name.includes(w));
  });
}

/**
 * From a player's section (the Player filter its sheet opens with): per playlist, how many of its clips have
 * one of those players, by the clip's key (`peopleOf`: a play's player, an own clip's Who, as filter keys). A
 * playlist with none is absent.
 */
export function clipsWithPlayers(
  rows: readonly Pick<SourcePlaylist, 'playlist'>[],
  players: ReadonlySet<string>,
  peopleOf: (clipKey: string) => readonly string[] | undefined,
): Map<string, number> {
  const out = new Map<string, number>();
  if (players.size === 0) return out;
  for (const { playlist } of rows) {
    let n = 0;
    for (const key of playlistClipIndex(playlist.items).position.keys()) {
      if (peopleOf(key)?.some((p) => players.has(p))) n += 1;
    }
    if (n > 0) out.set(playlist.id, n);
  }
  return out;
}

/** The playlists with the player's clips first, then the rest, each in the order given. */
export function withPlayersFirst<T extends Pick<SourcePlaylist, 'playlist'>>(rows: readonly T[], counts: ReadonlyMap<string, number>): { with: T[]; rest: T[] } {
  const withPlayer: T[] = [];
  const rest: T[] = [];
  for (const r of rows) (counts.has(r.playlist.id) ? withPlayer : rest).push(r);
  return { with: withPlayer, rest };
}

/** The clip keys of these playlists that are plays (`<match>:<event>`), for reading who is in them. */
export function playKeysOf(rows: readonly Pick<SourcePlaylist, 'playlist'>[]): string[] {
  const keys = new Set<string>();
  for (const { playlist } of rows) {
    for (const item of playlist.items) if (item.type === 'clip') keys.add(itemKey(item));
  }
  return [...keys];
}

/** A playlist's clips by key (`<match>:<event>`, `<match>:c:<id>`) and each one's place in it. */
export function playlistClipIndex(items: readonly PlaylistItem[]): { byKey: Map<string, VideoItem>; position: Map<string, number> } {
  const byKey = new Map<string, VideoItem>();
  const position = new Map<string, number>();
  for (const item of items) {
    if (!isVideoItem(item)) continue;
    const key = itemKey(item);
    if (byKey.has(key)) continue;
    byKey.set(key, item);
    position.set(key, position.size);
  }
  return { byKey, position };
}

/** Rows in the playlist's order; those it doesn't hold are left out. */
export function inPlaylistOrder<T>(rows: readonly T[], keyOf: (row: T) => string, position: ReadonlyMap<string, number>): T[] {
  return rows
    .filter((r) => position.has(keyOf(r)))
    .sort((a, b) => position.get(keyOf(a))! - position.get(keyOf(b))!);
}

/**
 * The clips to add as the playlist has them: each bare item (what the browser
 * builds from a key) takes the playlist row's trim, note, pans, drawings and
 * slow motion, never its uploaded file or group (the report hosts its own),
 * and they go in the playlist's order.
 */
export function asInPlaylist(bare: readonly VideoItem[], byKey: ReadonlyMap<string, VideoItem>, position: ReadonlyMap<string, number>): VideoItem[] {
  const out = bare.map((b): VideoItem => {
    const from = byKey.get(itemKey(b));
    if (!from || from.type !== b.type) return b;
    const copy = { ...from } as VideoItem;
    delete copy.r2Url;
    delete copy.groupId;
    return copy;
  });
  const at = (c: VideoItem) => position.get(itemKey(c)) ?? Number.MAX_SAFE_INTEGER;
  return out.map((c, i) => ({ c, i })).sort((a, b) => at(a.c) - at(b.c) || a.i - b.i).map((x) => x.c);
}
