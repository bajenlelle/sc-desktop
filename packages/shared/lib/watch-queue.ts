/**
 * What a recipient watches when they open a shared playlist, and how their
 * progress through it is counted. Pure, so the web watch view's rules are
 * tested here: which items make the list, where Resume starts, what counts
 * as watched, and that a clip is recorded as watched once.
 *
 * Clips are identified by game and event together: event ids number the
 * plays within one game, so two games in one playlist can share them.
 */
import type { Playlist, PlayByPlayEvent, PlaylistClipItem, PlaylistCustomItem, PlaylistTextCard, StoredMatch } from "../types/match";
import type { DrawingShape } from "./clip-drawing";
import type { SlowRate } from "./clip-timeline";
import { shippedCustomWindow, shippedStart, shippedTotals } from "./clip-timing";
import { clockAt, clockWords, gameClockAt, periodAt } from "./clip-composer";
import { customClipKey } from "./clip-key";
import { customItemWindow, keyPlayId, personKeyOf, type CustomClip } from "./custom-clip";
import { parseGameClock, personKey, playerName } from "./events";
import { buildGameTimeline } from "./game-timeline";
import { placeWhistles } from "./possession";
import { isClipItem } from "../types/match";
import type { OrgMembership } from "../types/org";
import { clipViewKey, customClipViewKey } from "./clip-views-db";
import { isStaffRole } from "./orgs";
import { itemViewKey, playableItems } from "./playlist-feed";

/** A drawing in the clip's uploaded file: `at` is seconds into the file. */
export interface WatchDrawing {
  id: string;
  at: number;
  hold: number;
  shapes: DrawingShape[];
  /** The shapes come one by one (clip-drawing.ts drawingStep). */
  stepped?: true;
}

/** A slow-motion section in the clip's uploaded file. */
export interface WatchSlow {
  id: string;
  at: number;
  length: number;
  rate: SlowRate;
}

/** Where in its game a stretch of video starts: the period, and the game clock when it can be read. */
export interface GameMoment {
  period: number;
  clock: number | null;
}

/**
 * One item a recipient can watch: a play's uploaded clip, a coach's own clip
 * of a stretch of the game (custom_clips; its labels are the coach's and are
 * never shown here), or a timed text card.
 */
export type WatchItem =
  | {
      kind: "clip";
      key: string;
      event: PlayByPlayEvent;
      matchId: string;
      r2Url: string;
      note?: string;
      drawings?: WatchDrawing[];
      slowMotion?: WatchSlow[];
    }
  | {
      kind: "custom";
      /** customClipKey: "<match>:c:<clip id>". */
      key: string;
      clip: CustomClip;
      matchId: string;
      r2Url: string;
      /** Where it is in its game: its key play's period and clock, else where its file ends (gameMomentAt); null when the game can't tell. */
      at: GameMoment | null;
      /** The play it is about, which names it when it has no name (custom-clip.ts keyPlayId); null without one, or unread. */
      keyPlay: PlayByPlayEvent | null;
      note?: string;
      drawings?: WatchDrawing[];
      slowMotion?: WatchSlow[];
    }
  | { kind: "text"; key: string; card: PlaylistTextCard };

/** An item with footage: a play's clip or a custom clip. */
export type VideoWatchItem = Exclude<WatchItem, { kind: "text" }>;

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * A clip's drawings and slow motion in its uploaded file's time: the file
 * starts at the clip's cut, which its key records (to a tenth of a second,
 * so a frozen frame can be a frame off the editor's). A key without a start
 * (older uploads) carries neither. Drawings outside the file (its first
 * and last tenth included) are dropped and sections are cut to it; its end
 * is its key's pre + post totals.
 */
export function clipWatchEffects(
  clip: Pick<PlaylistClipItem, "drawings" | "slowMotion">,
  r2Url: string,
): { drawings?: WatchDrawing[]; slowMotion?: WatchSlow[] } {
  const start = shippedStart(r2Url);
  if (start === null) return {};
  // The file runs at most its key's pre + post totals (less only when the play
  // was too early in the video for the whole pre-roll).
  const totals = shippedTotals(r2Url);
  const end = totals ? totals.pre + totals.post : Infinity;
  return effectsInFile(clip, start, end);
}

/**
 * A custom clip's drawings and slow motion in its uploaded file's time, as
 * clipWatchEffects for a play: the file runs the window its key records
 * (customClipShipKey), so it starts at that window's start and lasts its
 * length. A key without one carries neither.
 */
export function customWatchEffects(
  item: Pick<PlaylistCustomItem, "drawings" | "slowMotion">,
  r2Url: string,
): { drawings?: WatchDrawing[]; slowMotion?: WatchSlow[] } {
  const w = shippedCustomWindow(r2Url);
  if (!w) return {};
  return effectsInFile(item, w.start, w.end - w.start);
}

/** Drawings and slow motion from video seconds into a file that starts at `start` and runs `end` seconds. */
function effectsInFile(
  clip: Pick<PlaylistClipItem, "drawings" | "slowMotion">,
  start: number,
  end: number,
): { drawings?: WatchDrawing[]; slowMotion?: WatchSlow[] } {
  const drawings = (clip.drawings ?? [])
    .map((d) => ({ id: d.id, at: r3(d.t - start), hold: d.hold, shapes: d.shapes, ...(d.stepped ? { stepped: true as const } : {}) }))
    .filter((d) => d.at >= 0.1 && d.at < end - 0.1)
    .sort((a, b) => a.at - b.at);
  const slowMotion = (clip.slowMotion ?? [])
    .map((s) => {
      const at = Math.max(0, s.t - start);
      return { id: s.id, at: r3(at), length: r3(Math.min(s.t + s.length - start, end) - at), rate: s.rate };
    })
    .filter((s) => s.length >= 0.1)
    .sort((a, b) => a.at - b.at);
  return { ...(drawings.length ? { drawings } : {}), ...(slowMotion.length ? { slowMotion } : {}) };
}

/** The key a clip goes by in the watch list. */
export function clipKey(matchId: string, eventId: number): string {
  return `${matchId}:${eventId}`;
}

/** What a game needs for a custom clip's place in it: its plays, its sync and its marks. */
export type WatchGame = Pick<StoredMatch, "id" | "events" | "syncPoint" | "gameMarks">;

/** A coach's own clips for buildWatchItems: the clips read (by id), and their games. */
export interface WatchCustomClips {
  byId: ReadonlyMap<string, CustomClip>;
  gameFor?: (matchId: string) => WatchGame | undefined;
}

/**
 * How near a play has to be for the game clock to be read off the plays
 * alone. A player reads only the plays behind the clips shared with them, so
 * the play before a moment can be minutes away, across timeouts and
 * free throws, and counting down from it would show a clock that is wrong.
 */
const CLOCK_NEAR_PLAY_SECONDS = 30;

/**
 * Where second `t` of a game's video is in the game: the period (the game's
 * period marks, else the plays around it) and the clock, read through the
 * clock's stops and starts where the game keeps them (game marks' whistles),
 * else off a play of that period within CLOCK_NEAR_PLAY_SECONDS; otherwise
 * the period alone. Null for a game without a sync, or with nothing placed.
 */
export function gameMomentAt(game: WatchGame | undefined, t: number): GameMoment | null {
  return momentsOf(game)(t);
}

/** gameMomentAt for one game, its timeline laid out once (a playlist can hold many clips of one game). */
function momentsOf(game: WatchGame | undefined): (t: number) => GameMoment | null {
  if (!game?.syncPoint) return () => null;
  const tl = buildGameTimeline({ matchId: game.id, events: game.events ?? [], sync: game.syncPoint, marks: game.gameMarks ?? null, durationSeconds: null, preRoll: 0 });
  const whistles = placeWhistles(game.gameMarks?.whistles, tl.timeOf);
  return (t) => {
    const period = periodAt(tl.bands, t) ?? gameClockAt(t, tl.plays, whistles)?.period ?? null;
    if (period === null) return null;
    const readable =
      whistles.some((w) => w.period === period) ||
      tl.plays.some((p) => p.event.period === period && Math.abs(p.time - t) <= CLOCK_NEAR_PLAY_SECONDS);
    return { period, clock: readable ? clockAt(t, period, tl.plays, whistles) : null };
  };
}

/**
 * The playlist's items in order, as the recipient sees them. Clips that are
 * not uploaded yet are left out (a row they can never play only reads as
 * broken), and so are clips whose play the game data no longer has. A
 * coach's own clip joins with `custom`: one not uploaded, or that couldn't
 * be read (not in `custom.byId`), is left out the same way; without
 * `custom`, all of them are.
 */
export function buildWatchItems(playlist: Playlist, eventByKey: Map<string, PlayByPlayEvent>, custom?: WatchCustomClips): WatchItem[] {
  const items: WatchItem[] = [];
  const moments = new Map<string, (t: number) => GameMoment | null>();
  for (const item of playlist.items) {
    if (isClipItem(item)) {
      if (!item.r2Url) continue;
      const key = clipKey(item.matchId, item.eventId);
      const event = eventByKey.get(key);
      if (!event) continue;
      items.push({ kind: "clip", key, event, matchId: item.matchId, r2Url: item.r2Url, note: item.note, ...clipWatchEffects(item, item.r2Url) });
    } else if (item.type === "text") {
      items.push({ kind: "text", key: `text:${item.id}`, card: item });
    } else if (item.type === "custom") {
      const clip = custom?.byId.get(item.clipId);
      if (!item.r2Url || !clip) continue;
      const game = custom?.gameFor?.(item.matchId);
      const keyId = keyPlayId(clip);
      const keyPlay = keyId === null ? null : (eventByKey.get(clipKey(item.matchId, keyId)) ?? null);
      // Dated as a play is: by its key play; without one, by where the file ends (its key), else the row's clip now.
      const end = shippedCustomWindow(item.r2Url)?.end ?? customItemWindow(item, clip, game?.events ?? [], game?.syncPoint).end;
      let momentOf = moments.get(item.matchId);
      if (!momentOf) moments.set(item.matchId, (momentOf = momentsOf(game)));
      const keyClock = keyPlay ? parseGameClock(keyPlay.gameClockTime) : -1;
      items.push({
        kind: "custom",
        key: customClipKey(item.matchId, item.clipId),
        clip,
        matchId: item.matchId,
        r2Url: item.r2Url,
        at: keyPlay ? { period: keyPlay.period, clock: keyClock >= 0 ? keyClock : null } : momentOf(end),
        keyPlay,
        note: item.note,
        ...customWatchEffects(item, item.r2Url),
      });
    }
  }
  return items;
}

/** True when the clips come from more than one game, so each row names its game. */
export function isMultiGame(items: WatchItem[]): boolean {
  const games = new Set<string>();
  for (const item of items) if (item.kind !== "text") games.add(item.matchId);
  return games.size > 1;
}

/** The key a watch list item's watched mark goes by (clipViewKey, customClipViewKey). */
export function watchViewKey(playlistId: string, item: VideoWatchItem): string {
  return item.kind === "clip" ? clipViewKey(playlistId, item.matchId, item.event.eventId) : customClipViewKey(playlistId, item.clip.id);
}

/**
 * Where Resume starts: the first uploaded clip not yet watched, or null when
 * every one has been (or there are none). A coach's own clips count as the
 * list shows them: with `customById`, only those that could be read.
 */
export function firstUnwatchedKey(playlist: Playlist, watched: Set<string>, customById?: ReadonlyMap<string, CustomClip>): string | null {
  const clip = playableItems(playlist, customById).find((c) => !watched.has(itemViewKey(playlist.id, c)));
  if (!clip) return null;
  return clip.type === "clip" ? clipKey(clip.matchId, clip.eventId) : customClipKey(clip.matchId, clip.clipId);
}

/**
 * Watched and total over the uploaded clips, so 100% is always reachable; a
 * coach's own clips count as in firstUnwatchedKey.
 */
export function watchProgress(
  playlist: Playlist,
  watched: Set<string>,
  customById?: ReadonlyMap<string, CustomClip>,
): { watched: number; total: number } {
  const clips = playableItems(playlist, customById);
  return {
    watched: clips.filter((c) => watched.has(itemViewKey(playlist.id, c))).length,
    total: clips.length,
  };
}

/** The people in an item, keyed as personKey keys a play's player: the play's player, a custom clip's Who. */
export function watchItemPeople(item: WatchItem): string[] {
  if (item.kind === "text") return [];
  if (item.kind === "custom") return item.clip.players.map(personKeyOf);
  const key = personKey(item.event);
  return key ? [key] : [];
}

/** Whether the signed-in player (`personId`, my_players' personKey) is in the item: a play they made, a custom clip they are in. */
export function isMyWatchItem(item: WatchItem, personId: string | null | undefined): boolean {
  return !!personId && watchItemPeople(item).includes(personId);
}

/** Whose face an item's row shows: the play's player, a custom clip's first person; null for nobody. */
export function watchFace(item: WatchItem): { key: string; name: string } | null {
  if (item.kind === "clip") {
    const key = personKey(item.event);
    return key ? { key, name: playerName(item.event) } : null;
  }
  if (item.kind === "custom") {
    const first = item.clip.players[0];
    return first ? { key: personKeyOf(first), name: first.name } : null;
  }
  return null;
}

/**
 * A custom clip's title for players, where a play's kind goes: its name; else
 * its key play's kind ("Trea i"), as that play's own row reads; else just the
 * word ("Klipp"). Where it is in the game goes on the line under it, as a
 * play's does (customWatchWhen): a player reads a coach's own clip as any
 * other clip. Never its labels: they are the coach's own words.
 */
export function customWatchTitle(
  item: { clip: Pick<CustomClip, "name">; keyPlay?: PlayByPlayEvent | null },
  words: { clip: string; play?: (e: PlayByPlayEvent) => string },
): string {
  return item.clip.name?.trim() || (item.keyPlay && words.play ? words.play(item.keyPlay) : "") || words.clip;
}

/**
 * Where a custom clip is in its game (its `at`), in a play's words: the period ("P2") and the clock as a play's reads
 * ("01:55", formatGameClock), the clock null where the game can't tell it; null when the period isn't known either.
 */
export function customWatchWhen(at: GameMoment | null, period: (n: number) => string): { period: string; clock: string | null } | null {
  if (!at) return null;
  return { period: period(at.period), clock: at.clock !== null ? paddedClock(at.clock) : null };
}

/** "01:55", as a play's clock reads (Genius's "MM:SS"). */
function paddedClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** A moment in the game as a row says it: "Q2 4:31", "Q2" without a clock; null when unknown. */
export function momentWords(at: GameMoment | null, period: (n: number) => string): string | null {
  if (!at) return null;
  return at.clock !== null ? `${period(at.period)} ${clockWords(at.clock)}` : period(at.period);
}

/** How long a custom clip's uploaded file runs, in seconds, from its key; null for a key without a window. */
export function customFileLength(item: { r2Url: string }): number | null {
  const w = shippedCustomWindow(item.r2Url);
  return w ? w.end - w.start : null;
}

/** The names of the people in a custom clip, in its order: "Ali Kılıç, Sam Berg". */
export function customWatchPeople(clip: Pick<CustomClip, "players">): string {
  return clip.players.map((p) => p.name.trim()).filter(Boolean).join(", ");
}

/**
 * Whether the viewer gets a timeline they can drag. A clip counts as watched
 * once playback nears its end, so a player who could drag to the end would
 * mark it watched without watching it: players get a read-only progress
 * line. The playlist's owner and the coaches and admins of its club keep the
 * timeline, wherever they open it. Someone outside the club (an ex-member, a
 * playlist from another club) is a viewer like any player.
 */
export function canScrubPlaylist(
  viewer: { userId: string | null | undefined; myOrgs: OrgMembership[] },
  playlist: Pick<Playlist, "orgId" | "createdBy">,
): boolean {
  if (viewer.userId && playlist.createdBy === viewer.userId) return true;
  if (!playlist.orgId) return false;
  return isStaffRole(viewer.myOrgs.find((o) => o.orgId === playlist.orgId)?.role);
}

/**
 * Claims `key` in `recorded`: true the first time, false ever after. A watch
 * is recorded (and reported) only when this says so, however often playback
 * passes the watched point.
 */
export function recordOnce(recorded: Set<string>, key: string): boolean {
  if (recorded.has(key)) return false;
  recorded.add(key);
  return true;
}

/** A "#rgb" or "#rrggbb" colour, normalised to "#rrggbb"; null for anything else. */
function hexColor(raw: string | undefined): string | null {
  const v = raw?.trim() ?? "";
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return `#${[...v.slice(1)].map((c) => c + c).join("")}`.toLowerCase();
  return null;
}

/**
 * Jersey colours for a playlist whose team has none set (most: colours are
 * optional at import). Deep enough for white text on the cover, and never
 * the app's cyan, which is kept for controls.
 */
export const TINT_PALETTE = ["#c2410c", "#b91c1c", "#1d4ed8", "#15803d", "#7e22ce", "#a16207", "#be185d", "#0f766e"] as const;

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * The colour a playlist wears on the watch screen (its cover and header):
 * the team behind most of its clips, in that game's own colour if the coach
 * set one, else that team's own pick from TINT_PALETTE (the same team gets
 * the same colour everywhere). With no team at all, the seed (the
 * playlist's id) picks.
 */
export function playlistTint(
  items: WatchItem[],
  matchFor: (matchId: string) => Pick<StoredMatch, "homeTeam" | "awayTeam"> | undefined,
  seed: string,
): string {
  const team = playlistTeam(items, matchFor);
  if (team?.color) return team.color;
  return team ? teamTint(team.name) : TINT_PALETTE[hashString(seed) % TINT_PALETTE.length];
}

/**
 * The team behind most of a playlist's clips (the team the playlist is
 * about), with the colour the coach set for it in the first of its games
 * that has one, normalised; null when no clip names a team. Ties go to the
 * team counted first.
 */
export function playlistTeam(
  items: WatchItem[],
  matchFor: (matchId: string) => Pick<StoredMatch, "homeTeam" | "awayTeam"> | undefined,
): { name: string; color: string | null } | null {
  const votes = new Map<string, { n: number; name: string; color: string | null }>();
  for (const item of items) {
    if (item.kind === "text") continue;
    // A custom clip is its first person's team's.
    const side = item.kind === "custom" ? item.clip.players[0]?.teamNumber : (item.event.eventTeam?.teamNumber ?? item.event.player?.teamNumber);
    const match = matchFor(item.matchId);
    if (!match || (side !== 1 && side !== 2)) continue;
    const team = side === 1 ? match.homeTeam : match.awayTeam;
    const key = team.name.trim().toLowerCase();
    if (!key) continue;
    const v = votes.get(key);
    votes.set(key, { n: (v?.n ?? 0) + 1, name: v?.name ?? team.name.trim(), color: v?.color ?? hexColor(team.color) });
  }
  let best: { n: number; name: string; color: string | null } | null = null;
  for (const v of votes.values()) if (!best || v.n > best.n) best = v;
  return best ? { name: best.name, color: best.color } : null;
}

/**
 * A team's own pick from TINT_PALETTE, by name (case and spacing don't
 * matter): the same team wears the same colour on its playlists and on a
 * scouting report about it.
 */
export function teamTint(name: string): string {
  return TINT_PALETTE[hashString(name.trim().toLowerCase()) % TINT_PALETTE.length];
}
