/**
 * A playlist row's footage by what it is (clip-key.ts ClipRef): a play's clip
 * by its game and event, a coach's own clip by its game and clip id. Every
 * write to one row goes by this, never by an event id alone: a custom clip
 * has none (docs/custom-clips.md).
 */
import type { PlaylistClipItem, PlaylistCustomItem, PlaylistItem } from "../types/match";
import { customClipKey, type ClipRef } from "./clip-key";

export type { ClipRef } from "./clip-key";

/** The row's footage reference; null for a text card. */
export function refOf(item: PlaylistItem): ClipRef | null {
  if (item.type === "clip") return { kind: "play", matchId: item.matchId, eventId: item.eventId };
  if (item.type === "custom") return { kind: "custom", matchId: item.matchId, clipId: item.clipId };
  return null;
}

/** The key a list keys the row by: "<match>:<event>", "<match>:c:<clip id>". */
export function refKey(ref: ClipRef): string {
  return ref.kind === "play" ? `${ref.matchId}:${ref.eventId}` : customClipKey(ref.matchId, ref.clipId);
}

/** Whether the row is the one `ref` names. */
export function isItemOf(item: PlaylistItem, ref: ClipRef): item is PlaylistClipItem | PlaylistCustomItem {
  if (ref.kind === "play") return item.type === "clip" && item.matchId === ref.matchId && item.eventId === ref.eventId;
  return item.type === "custom" && item.matchId === ref.matchId && item.clipId === ref.clipId;
}

/** The row `ref` names, if the list holds it. */
export function findItem(items: readonly PlaylistItem[], ref: ClipRef): PlaylistClipItem | PlaylistCustomItem | undefined {
  return items.find((i): i is PlaylistClipItem | PlaylistCustomItem => isItemOf(i, ref));
}

export const sameRef = (a: ClipRef | null, b: ClipRef | null): boolean => (a === null || b === null ? a === b : refKey(a) === refKey(b));
