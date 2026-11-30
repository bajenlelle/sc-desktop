/**
 * A playlist's cover in a list (the mobile My playlists rows and the Up next
 * card): the colour the watch screen wears for it (playlistTint), the code
 * of the team it is about ("HAM"), and its most common kinds of play
 * ("3PT ×4"). Built from what the playlists store already holds (the
 * playlist's items and the games with their plays), so a list needs no
 * extra request. Its own module: watch-queue imports playlist-feed.
 */
import type { PlayByPlayEvent, Playlist, StoredMatch } from "../types/match";
import { isClipItem } from "../types/match";
import { eventShortLabel } from "./events";
import { teamShortCode } from "./team-names";
import { buildWatchItems, clipKey, playlistTeam, playlistTint } from "./watch-queue";

export interface PlaylistCover {
  /** "#rrggbb", the same colour the watch screen's header and cover use. */
  tint: string;
  /** The team the playlist is about, in three letters ("HAM"), or null when no clip names one. */
  code: string | null;
  /** The most common kinds of play, most first (ties in playlist order), at most three. */
  codes: { label: string; n: number }[];
}

/** The plays a playlist's clips point at, looked up once per game rather than per clip. */
function eventsFor(playlist: Playlist, matchLookup: ReadonlyMap<string, StoredMatch>): Map<string, PlayByPlayEvent> {
  const out = new Map<string, PlayByPlayEvent>();
  const byGame = new Map<string, Map<number, PlayByPlayEvent>>();
  for (const item of playlist.items) {
    if (!isClipItem(item)) continue;
    let plays = byGame.get(item.matchId);
    if (!plays) {
      plays = new Map((matchLookup.get(item.matchId)?.events ?? []).map((e) => [e.eventId, e]));
      byGame.set(item.matchId, plays);
    }
    const event = plays.get(item.eventId);
    if (event) out.set(clipKey(item.matchId, item.eventId), event);
  }
  return out;
}

export function playlistCover(playlist: Playlist, matchLookup: ReadonlyMap<string, StoredMatch>, top = 3): PlaylistCover {
  const items = buildWatchItems(playlist, eventsFor(playlist, matchLookup));
  const matchFor = (id: string) => matchLookup.get(id);
  const team = playlistTeam(items, matchFor);
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.kind !== "clip") continue;
    const label = eventShortLabel(item.event);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const codes = [...counts.entries()]
    .map(([label, n], i) => ({ label, n, i }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .slice(0, top)
    .map(({ label, n }) => ({ label, n }));
  return {
    tint: playlistTint(items, matchFor, playlist.id),
    code: team ? teamShortCode(team.name) || null : null,
    codes,
  };
}

/** "3PT ×4", or "3PT" for one. */
export function coverCodeLabel(c: { label: string; n: number }): string {
  return c.n > 1 ? `${c.label} ×${c.n}` : c.label;
}
