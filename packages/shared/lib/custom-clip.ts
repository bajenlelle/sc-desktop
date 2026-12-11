/**
 * A coach's own clip: a stretch of a game that isn't a play (custom_clips;
 * docs/custom-clips.md). Pure: what a clip is, where it sits in the video
 * now, and how it is keyed beside a play. The database is custom-clips-db.ts;
 * the stretch a new clip starts as is possession.ts.
 *
 * A clip is saved in the video's seconds with its key play as its anchor
 * (the play it is about: keyPlayIn), else the play nearest its middle. A resync moves the plays; the clip moves with its anchor,
 * by as much as the anchor moved (the highlight editor's hand cuts do the
 * same: rebaseProject). Without an anchor (a game with no play placed) it
 * stays where it was saved.
 */
import type { PlayByPlayEvent, PlaylistCustomItem, SyncPoint } from "../types/match";
import { computeVideoTime } from "./clip-timing";
import { isBookkeepingEvent } from "./events";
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

/**
 * How much a play says what a stretch is about, lower first: a basket, a
 * miss, a turnover, a steal or block, a foul, a rebound, anything else.
 */
function keyRank(e: PlayByPlayEvent): number {
  if (e.type === "2pt" || e.type === "3pt" || e.type === "freethrow") return e.isSuccessful ? 0 : 1;
  switch (e.type) {
    case "turnover":
      return 2;
    case "steal":
    case "block":
      return 3;
    case "foul":
      return 4;
    case "rebound":
      return 5;
    default:
      return 6;
  }
}

/**
 * The play a stretch of video is about: of the plays inside it, the one that
 * ranks first (keyRank), the latest of equals, so a possession is named by
 * how it ended ("3PT made", the last free throw). Null when no play is
 * placed inside it.
 */
export function keyPlayIn(
  start: number,
  end: number,
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
): { event: PlayByPlayEvent; time: number } | null {
  if (!sync) return null;
  const placed: { event: PlayByPlayEvent; time: number }[] = [];
  for (const event of events) {
    const time = computeVideoTime(event, sync);
    if (time != null) placed.push({ event, time });
  }
  return keyPlayAmong(placed, start, end);
}

/** keyPlayIn over plays already placed in the video (a game timeline's). */
export function keyPlayAmong<P extends { event: PlayByPlayEvent; time: number }>(plays: readonly P[], start: number, end: number): P | null {
  let best: P | null = null;
  let bestRank = Infinity;
  for (const p of plays) {
    if (p.time < start || p.time > end || isBookkeepingEvent(p.event)) continue;
    const rank = keyRank(p.event);
    if (rank < bestRank || (rank === bestRank && best && p.time >= best.time)) {
      best = p;
      bestRank = rank;
    }
  }
  return best;
}

/**
 * The play a new clip follows, rounded to the millisecond as it is stored:
 * its key play (keyPlayIn), which also names it; else, with no play inside
 * it, the one nearest its middle.
 */
export function anchorFor(
  start: number,
  end: number,
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
): { anchorEventId: number; anchorAt: number } | { anchorEventId: null; anchorAt: null } {
  const key = keyPlayIn(start, end, events, sync);
  const near = key ? { eventId: key.event.eventId, at: key.time } : nearestPlay(events, sync ?? undefined, (start + end) / 2);
  return near ? { anchorEventId: near.eventId, anchorAt: Math.round(near.at * 1000) / 1000 } : { anchorEventId: null, anchorAt: null };
}

/**
 * The play a clip is named by when it has no name: its anchor, when the
 * anchor was inside the clip as saved (anchorFor anchors a clip to its key
 * play). Both moved together since, so the stored seconds still tell. Null
 * for a clip with no play inside it.
 */
export function keyPlayId(clip: Pick<CustomClip, "start" | "end" | "anchorEventId" | "anchorAt">): number | null {
  if (clip.anchorEventId === null || clip.anchorAt === null) return null;
  return clip.anchorAt >= clip.start - 0.05 && clip.anchorAt <= clip.end + 0.05 ? clip.anchorEventId : null;
}

/** A clip's key play among a game's plays (keyPlayId); null without one, or when the plays don't hold it. */
export function keyPlayOf(
  clip: Pick<CustomClip, "start" | "end" | "anchorEventId" | "anchorAt">,
  events: readonly PlayByPlayEvent[] | undefined,
): PlayByPlayEvent | null {
  const id = keyPlayId(clip);
  return id === null ? null : (events?.find((e) => e.eventId === id) ?? null);
}

/** A clip's length, in seconds. */
export const customClipLength = (clip: Pick<CustomClip, "start" | "end">): number => clip.end - clip.start;

/**
 * Who is in a clip as a play's row in the coach's lists names its player, with the shirt number:
 * "#8 Wiggo Wiberg, #5 Ludvig Prytz"; empty when it names nobody.
 */
export function customClipPeopleWords(players: readonly CustomClipPerson[]): string {
  return players
    .map((p) => `${p.pno ? `#${p.pno} ` : ""}${p.name.trim()}`.trim())
    .filter(Boolean)
    .join(", ");
}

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
