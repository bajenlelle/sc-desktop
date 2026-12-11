/**
 * A coach's own clip: a stretch of a game that isn't a play (custom_clips;
 * docs/custom-clips.md). Pure: what a clip is, where it sits in the video
 * now, and how it is keyed beside a play. The database is custom-clips-db.ts;
 * the stretch a new clip starts as is possession.ts.
 *
 * A clip is saved in the video's seconds with the play nearest its middle
 * as its anchor. A resync moves the plays; the clip moves with its anchor,
 * by as much as the anchor moved (the highlight editor's hand cuts do the
 * same: rebaseProject). Without an anchor (a game with no play placed) it
 * stays where it was saved.
 */
import type { PlayByPlayEvent, PlaylistCustomItem, SyncPoint } from "../types/match";
import { computeVideoTime } from "./clip-timing";
import { nearestPlay } from "./highlight-games";

export { customClipKey, isCustomClipKey, parseClipKey, type ClipRef } from "./clip-key";

/** Someone in the clip: a player of either team, as the plays name them (lib/events.ts personKey). */
export interface CustomClipPerson {
  teamNumber: 1 | 2;
  playerId: number;
  pno: number | null;
  name: string;
  /** Set on Profixio's players: their ids share Genius's numbers. */
  source?: "profixio";
}

export interface CustomClip {
  id: string;
  userId: string;
  orgId: string | null;
  matchId: string;
  /** Seconds in the video when it was saved. */
  start: number;
  end: number;
  /** The play it follows when the sync changes, and that play's second when it was saved. */
  anchorEventId: number | null;
  anchorAt: number | null;
  name: string | null;
  players: CustomClipPerson[];
  createdAt: string;
  updatedAt: string;
}

/** Longest clip a coach can save: ten minutes (the table's check). */
export const CUSTOM_CLIP_MAX_SECONDS = 600;
/** Shortest: a second. */
export const CUSTOM_CLIP_MIN_SECONDS = 1;
/** Longest name. */
export const CUSTOM_CLIP_NAME_MAX = 120;

/**
 * Where the clip is in the video now: where it was saved, moved by as much as
 * its anchor play has moved since (a resync, the play given a place of its
 * own). As saved when it has no anchor or the anchor can't be placed now.
 */
export function customClipWindow(
  clip: Pick<CustomClip, "start" | "end" | "anchorEventId" | "anchorAt">,
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
): { start: number; end: number } {
  const shift = anchorShift(clip, events, sync);
  return { start: Math.max(0, clip.start + shift), end: clip.end + shift };
}

function anchorShift(
  clip: Pick<CustomClip, "anchorEventId" | "anchorAt">,
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
): number {
  if (clip.anchorEventId === null || clip.anchorAt === null || !sync) return 0;
  const anchor = events.find((e) => e.eventId === clip.anchorEventId);
  const now = anchor ? computeVideoTime(anchor, sync) : null;
  return now === null ? 0 : now - clip.anchorAt;
}

/**
 * Where a custom clip's row in a playlist plays in the video: the clip where it
 * is now (customClipWindow), with the row's own trim (its offsets widen the
 * clip when positive, narrow it when negative). Never shorter than a second.
 */
export function customItemWindow(
  item: Pick<PlaylistCustomItem, "preRollOffset" | "postRollOffset">,
  clip: Pick<CustomClip, "start" | "end" | "anchorEventId" | "anchorAt">,
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
): { start: number; end: number } {
  const w = customClipWindow(clip, events, sync);
  const start = Math.max(0, w.start - (item.preRollOffset ?? 0));
  const end = Math.max(start + CUSTOM_CLIP_MIN_SECONDS, w.end + (item.postRollOffset ?? 0));
  return { start, end };
}

/** The row offsets that make a custom clip's row play `win` (customItemWindow's inverse). */
export function customItemOffsets(
  clip: Pick<CustomClip, "start" | "end" | "anchorEventId" | "anchorAt">,
  win: { start: number; end: number },
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
): { preRollOffset: number; postRollOffset: number } {
  const w = customClipWindow(clip, events, sync);
  const r = (n: number) => Math.round(n * 10) / 10;
  return { preRollOffset: r(w.start - win.start), postRollOffset: r(win.end - w.end) };
}

/** The play a new clip follows: the one nearest its middle, rounded to the millisecond as it is stored. */
export function anchorFor(
  start: number,
  end: number,
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
): { anchorEventId: number; anchorAt: number } | { anchorEventId: null; anchorAt: null } {
  const near = nearestPlay(events, sync ?? undefined, (start + end) / 2);
  return near ? { anchorEventId: near.eventId, anchorAt: Math.round(near.at * 1000) / 1000 } : { anchorEventId: null, anchorAt: null };
}

/** A clip's length, in seconds. */
export const customClipLength = (clip: Pick<CustomClip, "start" | "end">): number => clip.end - clip.start;

/** The people as the plays name them, the clip's own key for each (personKey's). */
export function personKeyOf(p: CustomClipPerson): string {
  return p.source === "profixio" ? `px:${p.playerId}` : String(p.playerId);
}

/** The people a stored row holds, dropping anything malformed. */
export function normalizePeople(raw: unknown): CustomClipPerson[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomClipPerson[] = [];
  for (const p of raw.slice(0, 15)) {
    if (typeof p !== "object" || p === null) continue;
    const r = p as Record<string, unknown>;
    if ((r.teamNumber !== 1 && r.teamNumber !== 2) || typeof r.playerId !== "number" || !Number.isFinite(r.playerId)) continue;
    out.push({
      teamNumber: r.teamNumber,
      playerId: r.playerId,
      pno: typeof r.pno === "number" ? r.pno : null,
      name: typeof r.name === "string" ? r.name.slice(0, 80) : "",
      ...(r.source === "profixio" ? { source: "profixio" as const } : {}),
    });
  }
  return out;
}
