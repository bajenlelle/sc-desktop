/**
 * A video made from a playlist (2026-12-05, "Make a video…" in the playlist's Export menu): its clips copied into a
 * new highlight project, the playlist left as it is. Each clip keeps the stretch the playlist plays (its play, the
 * playlist's clip length and the clip's own trim), its drawings and slow motion, its vertical crop as framing set by
 * hand, and its note as text on the clip. A coach's own clip (custom clips, step 8) comes along the same way: the
 * stretch its row plays (customItemWindow), with its id on the clip's source. Text cards come along; stats cards, the
 * sample game's clips, plays that can't be placed in their video and custom clips the caller didn't pass are left
 * out and counted, so the caller can say so.
 */
import type { PlayByPlayEvent, PlaylistClipItem, PlaylistCustomItem, PlaylistItem, SyncPoint } from "../types/match";
import { clipBounds, computeVideoTime } from "./clip-timing";
import { customItemWindow, type CustomClip } from "./custom-clip";
import {
  type ClipSource,
  HIGHLIGHT_PROJECT_MAX_ITEMS,
  PRESETS,
  type HighlightFormat,
  type HighlightItem,
  type HighlightProjectDoc,
  type ProjectGame,
} from "./highlight-project";

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const CARD_MIN = 1;
const CARD_MAX = 10;

export interface PlaylistGame {
  id: string;
  sourceGameId?: string;
  homeTeam: { name: string };
  awayTeam: { name: string };
  date: string;
  syncPoint?: SyncPoint;
  isDemo?: boolean;
  events: readonly PlayByPlayEvent[];
}

export interface FromPlaylist {
  doc: HighlightProjectDoc;
  copied: { clips: number; cards: number };
  left: { unplaced: number; sample: number; statsCards: number; overLimit: number };
}

export function projectFromPlaylist(input: {
  /** The playlist's items to copy, in the order the video plays them (all, a selection, or what a filter shows). */
  items: readonly PlaylistItem[];
  games: ReadonlyMap<string, PlaylistGame>;
  /** The playlist's clip length: seconds before and after each play. */
  preRoll: number;
  postRoll: number;
  format: HighlightFormat;
  origin: { id: string; name: string };
  newId: () => string;
  /**
   * The coach's own clips the playlist's custom rows play, by id (listCustomClipsByIds). A custom row whose clip
   * isn't here can't be placed and is counted as unplaced.
   */
  customClips?: ReadonlyMap<string, CustomClip>;
}): FromPlaylist {
  const items: HighlightItem[] = [];
  const games: ProjectGame[] = [];
  const left = { unplaced: 0, sample: 0, statsCards: 0, overLimit: 0 };
  let clips = 0;
  let cards = 0;
  const full = () => items.length >= HIGHLIGHT_PROJECT_MAX_ITEMS;

  /** Where a footage row plays in its game's video and what its clip follows there; null when it can't be placed. */
  const place = (item: PlaylistClipItem | PlaylistCustomItem, game: PlaylistGame): { start: number; end: number; source: ClipSource } | null => {
    if (item.type === "custom") {
      // A coach's own clip: its window now (moved with its anchor play since it was saved) with the row's trim.
      const clip = input.customClips?.get(item.clipId);
      if (!clip) return null;
      const { start, end } = customItemWindow(item, clip, game.events, game.syncPoint);
      // The anchor where it is now, so the highlight moves with the play the way the saved clip does (rebaseProject);
      // as saved when it can't be placed (customClipWindow doesn't move the clip then either).
      const anchor = clip.anchorEventId === null ? undefined : game.events.find((e) => e.eventId === clip.anchorEventId);
      const now = anchor && game.syncPoint ? computeVideoTime(anchor, game.syncPoint) : null;
      const anchorAt = clip.anchorEventId === null ? null : now ?? clip.anchorAt;
      return {
        start,
        end,
        source: { matchId: game.id, playKey: null, eventIds: [], anchorEventId: anchorAt === null ? null : clip.anchorEventId, anchorAt: anchorAt === null ? null : r3(anchorAt), customClipId: clip.id },
      };
    }
    const event = game.events.find((e) => e.eventId === item.eventId);
    const at = event && game.syncPoint ? computeVideoTime(event, game.syncPoint) : null;
    if (at == null) return null;
    const { start, end } = clipBounds(at, input.preRoll, input.postRoll, item.preRollOffset ?? 0, item.postRollOffset ?? 0);
    return { start, end, source: { matchId: game.id, playKey: `${game.id}:${item.eventId}`, eventIds: [item.eventId], anchorEventId: item.eventId, anchorAt: r3(at) } };
  };

  for (const item of input.items) {
    if (item.type === "text") {
      if (item.card) {
        left.statsCards++;
        continue;
      }
      if (full()) {
        left.overLimit++;
        continue;
      }
      const seconds = Math.min(CARD_MAX, Math.max(CARD_MIN, item.durationSeconds || 3));
      items.push({ kind: "card", id: input.newId(), seconds, card: { type: "text", text: item.text } });
      cards++;
      continue;
    }
    const game = input.games.get(item.matchId);
    if (game?.isDemo) {
      left.sample++;
      continue;
    }
    const placed = game ? place(item, game) : null;
    if (!game || !placed) {
      left.unplaced++;
      continue;
    }
    if (full()) {
      left.overLimit++;
      continue;
    }
    const note = item.note?.trim();
    items.push({
      kind: "clip",
      id: input.newId(),
      source: placed.source,
      in: r3(placed.start),
      out: r3(placed.end),
      // The playlist's own stretch: framing doesn't tighten it.
      trimmed: true,
      crop: item.cropKeyframes?.length ? { mode: "manual", keyframes: item.cropKeyframes } : { mode: "centre" },
      ...(item.drawings?.length ? { drawings: item.drawings } : {}),
      ...(item.slowMotion?.length ? { slows: item.slowMotion } : {}),
      ...(note ? { texts: [{ id: input.newId(), role: "text" as const, text: note, pos: "lower" as const }] } : {}),
    });
    clips++;
    if (!games.some((g) => g.matchId === game.id)) {
      games.push({ matchId: game.id, ...(game.sourceGameId ? { sourceGameId: game.sourceGameId } : {}), title: `${game.homeTeam.name} – ${game.awayTeam.name}`, date: game.date });
    }
  }

  const doc: HighlightProjectDoc = {
    v: 1,
    format: input.format,
    preset: "custom",
    subject: { kind: "clips" },
    games: [...games].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    items,
    music: null,
    audio: { gameVolume: 1 },
    transitions: "cut",
    targetSeconds: PRESETS.custom.targetSeconds,
    origin: { kind: "playlist", id: input.origin.id, name: input.origin.name },
  };
  return { doc, copied: { clips, cards }, left };
}
