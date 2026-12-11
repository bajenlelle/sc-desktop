/**
 * Pure logic for consumption surfaces (web/mobile my-playlists) that load
 * match context for playlists: which matches a feed actually needs, merging
 * separately-fetched events into light match shells, and club-badged team
 * maps for the aggregated player feed.
 */
import { isClipItem, isVideoItem, type Playlist, type PlaylistItem, type PlayByPlayEvent, type StoredMatch } from '../types/match';
import type { OrgTeam } from '../types/org';
import { keyPlayId, type CustomClip } from './custom-clip';

/**
 * The matches a set of playlists can actually play: unique matchIds from
 * clip items shipped to R2. Unshipped clips never render on consumption
 * surfaces, so their matches' events would be dead weight.
 */
export function collectReferencedMatchIds(playlists: Playlist[]): string[] {
  const ids = new Set<string>();
  for (const pl of playlists) {
    for (const item of pl.items) {
      if (isClipItem(item) && item.r2Url) ids.add(item.matchId);
    }
  }
  return [...ids];
}

/**
 * The plays those same shipped clips stand on, by match: what a consumption
 * surface will look up. Handed to listEventsForMatches as `required`, so a
 * cached play-by-play read before a newer share from the same game (a
 * recipient sees only the plays behind clips shared with them) is read
 * again instead of silently dropping the new playlist's clips.
 */
export function collectReferencedPlays(playlists: Playlist[]): Map<string, Set<number>> {
  const plays = new Map<string, Set<number>>();
  for (const pl of playlists) {
    for (const item of pl.items) {
      if (!isClipItem(item) || !item.r2Url) continue;
      let set = plays.get(item.matchId);
      if (!set) plays.set(item.matchId, (set = new Set()));
      set.add(item.eventId);
    }
  }
  return plays;
}

/**
 * The games of the coach's own clips the playlists can play: read with the
 * plays, for the plays each clip is named by and the clock it starts at.
 */
export function collectReferencedCustomGames(playlists: Playlist[]): string[] {
  const ids = new Set<string>();
  for (const pl of playlists) {
    for (const item of pl.items) {
      if (item.type === 'custom' && item.r2Url) ids.add(item.matchId);
    }
  }
  return [...ids];
}

/**
 * The plays the coach's own clips are named by (custom-clip.ts keyPlayId), by
 * match: read with the plays behind the clips, so a row says "Trea i" and
 * not "Klipp". A player may read them (current_user_visible_clip_keys).
 */
export function customClipKeyPlays(clips: readonly Pick<CustomClip, 'matchId' | 'start' | 'end' | 'anchorEventId' | 'anchorAt'>[]): Map<string, Set<number>> {
  const plays = new Map<string, Set<number>>();
  for (const clip of clips) {
    const id = keyPlayId(clip);
    if (id === null) continue;
    let set = plays.get(clip.matchId);
    if (!set) plays.set(clip.matchId, (set = new Set()));
    set.add(id);
  }
  return plays;
}

/** Whether every play in `needed` is among the games' plays read. */
export function holdsPlays(byMatch: Readonly<Record<string, readonly PlayByPlayEvent[]>>, needed: ReadonlyMap<string, ReadonlySet<number>>): boolean {
  for (const [matchId, ids] of needed) {
    const have = new Set((byMatch[matchId] ?? []).map((e) => e.eventId));
    for (const id of ids) if (!have.has(id)) return false;
  }
  return true;
}

/** Two sets of plays by match, as one. */
export function mergePlays(a: ReadonlyMap<string, ReadonlySet<number>>, b: ReadonlyMap<string, ReadonlySet<number>>): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  for (const m of [a, b]) for (const [k, ids] of m) out.set(k, new Set([...(out.get(k) ?? []), ...ids]));
  return out;
}

/**
 * The coach's own clips (custom_clips) a set of playlists can play: the ids
 * of the shipped ones, each once. What a consumption surface reads with
 * listCustomClipsByIds; RLS lets a recipient read a clip in a playlist they
 * can read.
 */
export function collectReferencedCustomClips(playlists: Playlist[]): string[] {
  const ids = new Set<string>();
  for (const pl of playlists) {
    for (const item of pl.items) {
      if (item.type === 'custom' && item.r2Url) ids.add(item.clipId);
    }
  }
  return [...ids];
}

/**
 * Every matchId referenced by a clip, shipped or not — the editing surface's
 * counterpart to `collectReferencedMatchIds`.
 *
 * The coach's playlist editor renders a clip row only when it can resolve the
 * clip's event (an unresolvable clip vanishes from the list), and clips are
 * built long before they are shipped to R2. So the editor must load events for
 * unshipped clips too, where a consumption surface deliberately skips them.
 */
export function collectClipMatchIds(playlists: Playlist[]): string[] {
  const ids = new Set<string>();
  for (const pl of playlists) {
    for (const item of pl.items) {
      // A coach's own clip plays from its game's video and follows its game's plays (docs/custom-clips.md).
      if (isVideoItem(item)) ids.add(item.matchId);
    }
  }
  return [...ids];
}

/**
 * Games a set of playlists' clips use that aren't in `knownIds` (the active
 * space's list). A clip can sit on a game in another space: a playlist that
 * stayed in the personal space after its game moved to a club, or a club
 * playlist with a clip on the personal sample game. The editor must fetch
 * those games separately, or the clips vanish (an unresolvable clip renders
 * nothing).
 */
export function missingClipMatchIds(playlists: Playlist[], knownIds: ReadonlySet<string>): string[] {
  return collectClipMatchIds(playlists).filter((id) => !knownIds.has(id));
}

/** Whether a playlist's clips can all be shown: their games' plays are read, still to come, or failed. */
export type PlaysState = 'ready' | 'loading' | 'failed';

/**
 * Whether every game the playlist's clips are on has been read: "failed"
 * when a read failed, "loading" while one is still to come. No playlist, or
 * one without clips, is ready. A game in `read` counts as read even if an
 * earlier read of it failed.
 */
export function playlistPlaysState(
  items: readonly PlaylistItem[] | null,
  read: ReadonlySet<string>,
  failed: ReadonlySet<string>,
): PlaysState {
  let loading = false;
  for (const item of items ?? []) {
    if (!isVideoItem(item) || read.has(item.matchId)) continue;
    if (failed.has(item.matchId)) return 'failed';
    loading = true;
  }
  return loading ? 'loading' : 'ready';
}

/**
 * Which of the games asked for count as read after a read of their plays. A
 * game whose plays came back counts only once its game is in memory too
 * (`rows`): the plays read reads the game's row itself, so a game with plays
 * but no row means the row's own read failed, and the game failed. A game
 * whose read failed, failed. A game neither read nor failed (the reader may
 * not see it, or it is gone) counts as read: it has no plays to show. Each
 * game is named once, in the order asked.
 */
export function settlePlaysRead(
  asked: readonly string[],
  got: { byMatch: Readonly<Record<string, readonly PlayByPlayEvent[]>>; failed: readonly string[] },
  rows: ReadonlySet<string>,
): { read: string[]; failed: string[] } {
  const failedIds = new Set(got.failed);
  const read: string[] = [];
  const failed: string[] = [];
  for (const id of new Set(asked)) {
    if (failedIds.has(id) || (got.byMatch[id] && !rows.has(id))) failed.push(id);
    else read.push(id);
  }
  return { read, failed };
}

/**
 * Of these playlists (by id), the ones whose clips' games are all read: an
 * upload held until their plays were in memory can go on. The first playlist
 * with an id wins, so pass the open one first (it is the freshest copy). An
 * id with no playlist here is left out.
 */
export function playlistsWithPlaysRead(
  ids: Iterable<string>,
  playlists: readonly (Playlist | null | undefined)[],
  read: ReadonlySet<string>,
): string[] {
  const none = new Set<string>();
  const ready: string[] = [];
  for (const id of ids) {
    const pl = playlists.find((p) => p?.id === id);
    if (pl && playlistPlaysState(pl.items, read, none) === 'ready') ready.push(id);
  }
  return ready;
}

/**
 * Fill listMatchesLight shells with events fetched via listEventsForMatches.
 * Callers must publish the merged result in ONE state update — clip rows
 * silently drop when an event lookup misses, so a light-shells-first render
 * window would flash every playlist empty.
 */
export function mergeEventsIntoMatches(
  shells: StoredMatch[],
  eventsByMatch: Record<string, PlayByPlayEvent[]>
): StoredMatch[] {
  return shells.map((m) => ({ ...m, events: eventsByMatch[m.id] ?? [] }));
}

/**
 * Team map for the feed's badges. In the aggregated multi-club feed each
 * team name is prefixed with its club ("AIK · U16") so identically-named
 * teams from different clubs stay tellable apart; single-club and scoped
 * feeds keep raw names. Null entries (a club whose context failed to load)
 * are skipped without breaking the org↔teams pairing.
 */
export function buildAggregatedTeamMap(
  entries: Array<{ orgName?: string; teams: OrgTeam[] } | null>,
  multiClub: boolean
): Map<string, OrgTeam> {
  const map = new Map<string, OrgTeam>();
  for (const entry of entries) {
    if (!entry) continue;
    for (const t of entry.teams) {
      const name = multiClub && entry.orgName ? `${entry.orgName} · ${t.name}` : t.name;
      map.set(t.id, { ...t, name });
    }
  }
  return map;
}
