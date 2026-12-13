/**
 * A coach's own clip: a stretch of a game that isn't a play (custom_clips;
 * docs/custom-clips.md). Pure: what a clip is, where it sits in the video
 * now, and how it is keyed beside a play. The database is custom-clips-db.ts;
 * the stretch a new clip starts as is possession.ts.
 *
 * A clip is saved in the video's seconds with its key play as its anchor
 * (the play it is about: keyPlayIn), else the play nearest its middle. A clip
 * the composer proposed and the coach saved as it was follows the game's sync
 * by its anchor (a corrected tip-off moves the plays, and the proposal was
 * made from them). One whose edges the coach set against the footage
 * (`edgesSet`) stays where it was saved: the footage doesn't move when the
 * sync is corrected. A single play's own place (Fix sync's "Only this play")
 * never moves a clip. Without an anchor it stays where it was saved.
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
  /**
   * The play it follows when the sync changes, and that play's second when it was saved under the game's
   * sync, not counting a place of the play's own (anchorBaseTime).
   */
  anchorEventId: number | null;
  anchorAt: number | null;
  /** The anchor is the play inside it that it is about, which names it (keyPlayIn); false for the nearest play to a clip with none inside. */
  anchorIsKey: boolean;
  /** The coach moved its edges against the footage (or cut it by hand): it stays where it is when the sync changes. */
  edgesSet: boolean;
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
 * its anchor play has moved under the game's sync since (a corrected tip-off,
 * a quarter's own sync, a cut), never by a play's own place. As saved when its
 * edges were set by hand, when it has no anchor, or when the anchor can't be
 * placed now.
 */
export function customClipWindow(
  clip: Pick<CustomClip, "start" | "end" | "anchorEventId" | "anchorAt"> & { edgesSet?: boolean },
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
): { start: number; end: number } {
  const shift = anchorShift(clip, events, sync);
  return { start: Math.max(0, clip.start + shift), end: clip.end + shift };
}

function anchorShift(
  clip: Pick<CustomClip, "anchorEventId" | "anchorAt"> & { edgesSet?: boolean },
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
): number {
  if (clip.edgesSet || clip.anchorEventId === null || clip.anchorAt === null || !sync) return 0;
  const anchor = events.find((e) => e.eventId === clip.anchorEventId);
  const now = anchor ? anchorBaseTime(anchor, sync) : null;
  return now === null ? 0 : now - clip.anchorAt;
}

/**
 * A play's second under the game's sync (its period's, a cut's), not counting a place of its own: what an anchor
 * is measured by, so fixing one play's place ("Only this play") moves no clip.
 */
export function anchorBaseTime(event: Pick<PlayByPlayEvent, "realWorldTime" | "period">, sync: SyncPoint): number | null {
  return computeVideoTime({ realWorldTime: event.realWorldTime, period: event.period }, sync);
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
 * How much a play says what a stretch is about, lower first: a basket (a field
 * goal before a free throw, so an and-one is named by its basket), a miss, a
 * turnover, a steal or block, a foul, a rebound, anything else.
 */
function keyRank(e: PlayByPlayEvent): number {
  if (e.type === "2pt" || e.type === "3pt") return e.isSuccessful ? 0 : 1;
  if (e.type === "freethrow") return e.isSuccessful ? 0.5 : 1;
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
  ourSide: 1 | 2 | null = null,
): { event: PlayByPlayEvent; time: number } | null {
  if (!sync) return null;
  const placed: { event: PlayByPlayEvent; time: number }[] = [];
  for (const event of events) {
    const time = computeVideoTime(event, sync);
    if (time != null) placed.push({ event, time });
  }
  return keyPlayAmong(placed, start, end, ourSide);
}

/** The side a play is by: its player's team, else its team's; null when it names neither. */
function sideOfPlay(e: PlayByPlayEvent): 1 | 2 | null {
  const n = e.player?.teamNumber ?? e.eventTeam?.teamNumber;
  return n === 1 || n === 2 ? n : null;
}

/** The plays that are one moment seen from the other side: a turnover and its steal, a miss and its block, a foul and the foul drawn. */
function pairedTypes(e: PlayByPlayEvent): readonly string[] {
  if (e.type === "turnover") return ["steal"];
  if (e.type === "steal") return ["turnover"];
  if ((e.type === "2pt" || e.type === "3pt") && !e.isSuccessful) return ["block"];
  if (e.type === "block") return ["2pt", "3pt"];
  if (e.type === "foul") return ["foulon"];
  if (e.type === "foulon") return ["foul"];
  return [];
}

/** How near in the video a paired play is logged: the feed stamps a steal and its turnover a moment apart at most. */
const PAIR_SECONDS = 2;

/**
 * keyPlayIn over plays already placed in the video (a game timeline's). With
 * `ourSide`, the coach's team: when the key play is the other side's half of a
 * moment the coach's team made (their steal, their block, the foul they drew),
 * that half is the key play, so a clip of our steal is "Steal" with our player.
 */
export function keyPlayAmong<P extends { event: PlayByPlayEvent; time: number }>(
  plays: readonly P[],
  start: number,
  end: number,
  ourSide: 1 | 2 | null = null,
): P | null {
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
  if (!best || ourSide === null || sideOfPlay(best.event) === ourSide) return best;
  const pairs = pairedTypes(best.event);
  if (pairs.length === 0) return best;
  const ours = plays.find(
    (p) =>
      p !== best &&
      pairs.includes(p.event.type) &&
      sideOfPlay(p.event) === ourSide &&
      Math.abs(p.time - best!.time) <= PAIR_SECONDS &&
      p.time >= start - PAIR_SECONDS &&
      p.time <= end + PAIR_SECONDS,
  );
  return ours ?? best;
}

/**
 * The play a new clip follows: its key play (keyPlayIn, from `ourSide`'s side
 * when the coach has a team), which also names it; else, with no play inside
 * it, the one nearest its middle. Its second is measured under the game's sync
 * (anchorBaseTime) and rounded to the millisecond as it is stored.
 */
export function anchorFor(
  start: number,
  end: number,
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
  ourSide: 1 | 2 | null = null,
): { anchorEventId: number; anchorAt: number; anchorIsKey: boolean } | { anchorEventId: null; anchorAt: null; anchorIsKey: false } {
  const none = { anchorEventId: null, anchorAt: null, anchorIsKey: false as const };
  if (!sync) return none;
  const key = keyPlayIn(start, end, events, sync, ourSide);
  const nearId = key ? key.event.eventId : nearestPlay(events, sync, (start + end) / 2)?.eventId;
  const anchor = nearId === undefined ? undefined : events.find((e) => e.eventId === nearId);
  const at = anchor ? anchorBaseTime(anchor, sync) : null;
  return anchor && at !== null ? { anchorEventId: anchor.eventId, anchorAt: Math.round(at * 1000) / 1000, anchorIsKey: !!key } : none;
}

/** What saving an edit (or an Undo) writes over a clip: the fields of custom-clips-db.ts CustomClipChange. */
export interface CustomClipEditChange {
  start?: number;
  end?: number;
  anchorEventId?: number | null;
  anchorAt?: number | null;
  anchorIsKey?: boolean;
  edgesSet?: boolean;
  name: string | null;
  players: CustomClipPerson[];
}

/**
 * What saving the composer's draft over a clip changes. The composer opens on where the clip is shown now (its
 * window under today's sync: customClipWindow), so its range is new only when it differs from that window; a new
 * name or Who alone leaves the range, the anchor and whether the clip follows the sync as they are. A new range
 * is set against the footage (`edgesSet`, true unless the caller says otherwise) and takes the anchor that goes
 * with it (anchorFor).
 */
export function customClipEdit(
  clip: CustomClip,
  draft: { start: number; end: number; name: string; players: readonly CustomClipPerson[] },
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
  ourSide: 1 | 2 | null = null,
  edgesSet = true,
): { rangeChanged: boolean; change: CustomClipEditChange } {
  const shown = customClipWindow(clip, events, sync);
  const rangeChanged = Math.abs(shown.start - draft.start) >= 0.01 || Math.abs(shown.end - draft.end) >= 0.01;
  const base = { name: draft.name.trim() || null, players: [...draft.players] };
  if (!rangeChanged) return { rangeChanged, change: base };
  return {
    rangeChanged,
    change: { start: draft.start, end: draft.end, ...anchorFor(draft.start, draft.end, events, sync, ourSide), edgesSet, ...base },
  };
}

/** The change that puts a clip back exactly as it was stored: its range, its anchor, whether it follows the sync, its name and Who (an Undo). */
export function customClipRestore(clip: CustomClip): Required<CustomClipEditChange> {
  return {
    start: clip.start,
    end: clip.end,
    anchorEventId: clip.anchorEventId,
    anchorAt: clip.anchorAt,
    anchorIsKey: clip.anchorIsKey,
    edgesSet: clip.edgesSet,
    name: clip.name,
    players: [...clip.players],
  };
}

/** The play a clip is named by when it has no name: its anchor, when that is its key play (anchorFor); null for a clip with no play inside it. */
export function keyPlayId(clip: Pick<CustomClip, "anchorEventId" | "anchorIsKey">): number | null {
  return clip.anchorIsKey ? clip.anchorEventId : null;
}

/** A clip's key play among a game's plays (keyPlayId); null without one, or when the plays don't hold it. */
export function keyPlayOf(clip: Pick<CustomClip, "anchorEventId" | "anchorIsKey">, events: readonly PlayByPlayEvent[] | undefined): PlayByPlayEvent | null {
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
