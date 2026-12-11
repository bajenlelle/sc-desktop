/**
 * A video made from a playlist (2026-12-05, "Make a video…" in the playlist's Export menu): its clips copied into a
 * new highlight project, the playlist left as it is. Each clip keeps the stretch the playlist plays (its play, the
 * playlist's clip length and the clip's own trim), its drawings and slow motion, its vertical crop as framing set by
 * hand, and its note as text on the clip. Text cards come along; stats cards, the sample game's clips and plays that
 * can't be placed in their video are left out and counted, so the caller can say so.
 */
import type { PlayByPlayEvent, PlaylistItem, SyncPoint } from "../types/match";
import { clipBounds, computeVideoTime } from "./clip-timing";
import {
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
}): FromPlaylist {
  const items: HighlightItem[] = [];
  const games: ProjectGame[] = [];
  const left = { unplaced: 0, sample: 0, statsCards: 0, overLimit: 0 };
  let clips = 0;
  let cards = 0;
  const full = () => items.length >= HIGHLIGHT_PROJECT_MAX_ITEMS;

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
    // A custom clip joins a highlight in step 8 of custom clips (docs/custom-clips.md); until then it can't be placed.
    if (item.type === "custom") {
      left.unplaced++;
      continue;
    }
    const game = input.games.get(item.matchId);
    if (game?.isDemo) {
      left.sample++;
      continue;
    }
    const event = game?.events.find((e) => e.eventId === item.eventId);
    const at = game && event && game.syncPoint ? computeVideoTime(event, game.syncPoint) : null;
    if (!game || at == null) {
      left.unplaced++;
      continue;
    }
    if (full()) {
      left.overLimit++;
      continue;
    }
    const { start, end } = clipBounds(at, input.preRoll, input.postRoll, item.preRollOffset ?? 0, item.postRollOffset ?? 0);
    const note = item.note?.trim();
    items.push({
      kind: "clip",
      id: input.newId(),
      source: { matchId: game.id, playKey: `${game.id}:${item.eventId}`, eventIds: [item.eventId], anchorEventId: item.eventId, anchorAt: r3(at) },
      in: r3(start),
      out: r3(end),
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
