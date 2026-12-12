/**
 * What the game view's clip composer works with (docs/custom-clips.md): a
 * coach's own clips placed on the game's axis beside its plays, the range
 * being made and how its edges move, the game clock at a second of the video,
 * and the words a clip is shown with. Pure; the composer is
 * apps/desktop/src/components/game/clip-composer.tsx.
 */
import type { PlayByPlayEvent, SyncPoint } from "../types/match";
import { isBookkeepingEvent, periodLabel } from "./events";
import { clockSeconds } from "./game-flow";
import {
  CUSTOM_CLIP_MAX_SECONDS,
  CUSTOM_CLIP_MIN_SECONDS,
  customClipKey,
  customClipWindow,
  keyPlayOf,
  type CustomClip,
  type CustomClipPerson,
} from "./custom-clip";
import { possessionAround, type PossessionPlay, type PossessionTimeline } from "./possession";

/** A coach's own clip where it is in the video now, beside the plays in a game's list. */
export interface TimedCustomClip {
  kind: "custom";
  /** "<match>:c:<clip id>" (clip-key.ts). */
  key: string;
  clip: CustomClip;
  /** Seconds in the video now: where it was saved, moved with its anchor play (customClipWindow). */
  start: number;
  end: number;
  /** The period it starts in (or the last one before it, in a break); null for a game with no periods placed. */
  period: number | null;
}

/** A period's place on the axis (the game timeline's PeriodBand is one). */
export interface ClipBand {
  period: number;
  start: number;
  end: number;
}

/** The period a second belongs to: the one it is in, else the last one that started before it, else the first. */
export function periodAt(bands: readonly ClipBand[], t: number): number | null {
  if (bands.length === 0) return null;
  let last: ClipBand | null = null;
  for (const b of bands) {
    if (t >= b.start && t <= b.end) return b.period;
    if (b.start <= t) last = b;
  }
  return (last ?? bands[0]).period;
}

/**
 * The game's clips where they are now, by where they end: a clip is listed
 * after the plays it holds (docs/custom-clips.md, "Where a clip is listed").
 * Its period is its key play's, else the one it ends in.
 */
export function timeCustomClips(
  clips: readonly CustomClip[],
  events: readonly PlayByPlayEvent[],
  sync: SyncPoint | null | undefined,
  bands: readonly ClipBand[],
): TimedCustomClip[] {
  return clips
    .map((clip) => {
      const { start, end } = customClipWindow(clip, events, sync);
      const period = keyPlayOf(clip, events)?.period ?? periodAt(bands, end) ?? periodAt(bands, start);
      return { kind: "custom" as const, key: customClipKey(clip.matchId, clip.id), clip, start, end, period };
    })
    .sort((a, b) => a.end - b.end || a.clip.createdAt.localeCompare(b.clip.createdAt));
}

/** How a clip being made started: the stretch around a play or a second, a fixed length, I or O, a play's own clip, or a saved clip opened again. */
export type ClipPrefill = "possession" | "fixed" | "io" | "play" | "edit";

/** A clip being made or changed in the composer. */
export interface ClipDraft {
  /** The clip being changed; null for a new one. */
  clipId: string | null;
  prefill: ClipPrefill;
  start: number;
  end: number;
  /** What the composer proposed, to tell afterwards which edges the coach moved. */
  proposed: { start: number; end: number };
  name: string;
  players: readonly CustomClipPerson[];
  labelIds: readonly string[];
  /**
   * Whether the coach has said who is in it (or the clip had its people).
   * Until then Who follows the clip's key play (draftWho), so a clip of
   * Pedro's three is Pedro's without a click.
   */
  whoSet: boolean;
}

export function newDraft(prefill: ClipPrefill, range: { start: number; end: number }, fields: Partial<Pick<ClipDraft, "clipId" | "name" | "players" | "labelIds">> = {}): ClipDraft {
  return {
    clipId: fields.clipId ?? null,
    prefill,
    start: range.start,
    end: range.end,
    proposed: { start: range.start, end: range.end },
    name: fields.name ?? "",
    players: fields.players ?? [],
    labelIds: fields.labelIds ?? [],
    whoSet: fields.players !== undefined,
  };
}

/**
 * Whether a clip runs over more than one possession: it holds a play outside the stretch of play around its key
 * play (possessionAround). Its Who then starts empty: a run of possessions is rarely one player's. False where the
 * feed can't split possessions, or with no key play.
 */
export function spansPossessions(tl: PossessionTimeline, range: { start: number; end: number }, keyPlay: PossessionPlay | null): boolean {
  if (!keyPlay) return false;
  const around = possessionAround(tl, { play: keyPlay });
  if (around.kind !== "possession") return false;
  return tl.plays.some(
    (p) => p.time >= range.start && p.time <= range.end && (p.time < around.start || p.time > around.end) && !isBookkeepingEvent(p.event),
  );
}

/** Who a draft holds until the coach sets it: its key play's player (custom-clip.ts keyPlayAmong), else nobody. */
export function draftWho(draft: Pick<ClipDraft, "players" | "whoSet">, keyPlay: Pick<PlayByPlayEvent, "player"> | null): readonly CustomClipPerson[] {
  if (draft.whoSet) return draft.players;
  const person = keyPlay ? personOf(keyPlay) : null;
  return person ? [person] : [];
}

export type ClipEdge = "start" | "end";

/**
 * One edge dragged to `t`, the other where it is: never before the video's
 * start or past its end, never shorter than a clip may be (the edge stops
 * there, it doesn't push the other), never longer (likewise).
 */
export function moveEdge(range: { start: number; end: number }, edge: ClipEdge, t: number, duration: number | null): { start: number; end: number } {
  const max = duration ?? Infinity;
  if (edge === "start") {
    const lo = Math.max(0, range.end - CUSTOM_CLIP_MAX_SECONDS);
    const hi = range.end - CUSTOM_CLIP_MIN_SECONDS;
    return { start: Math.min(hi, Math.max(lo, t)), end: range.end };
  }
  const lo = range.start + CUSTOM_CLIP_MIN_SECONDS;
  const hi = Math.min(max, range.start + CUSTOM_CLIP_MAX_SECONDS);
  return { start: range.start, end: Math.max(lo, Math.min(hi, t)) };
}

/**
 * An edge set at the playhead (I, O): where the playhead is past the other
 * edge (I after the end, O before the start), the clip moves there whole,
 * its length kept, instead of turning inside out.
 */
export function setEdgeAt(range: { start: number; end: number }, edge: ClipEdge, t: number, duration: number | null): { start: number; end: number } {
  const length = range.end - range.start;
  const max = duration ?? Infinity;
  if (edge === "start" && t > range.end - CUSTOM_CLIP_MIN_SECONDS) {
    const start = Math.max(0, Math.min(t, max - CUSTOM_CLIP_MIN_SECONDS));
    return { start, end: Math.min(max, start + length) };
  }
  if (edge === "end" && t < range.start + CUSTOM_CLIP_MIN_SECONDS) {
    const end = Math.min(max, Math.max(t, CUSTOM_CLIP_MIN_SECONDS));
    return { start: Math.max(0, end - length), end };
  }
  return moveEdge(range, edge, t, duration);
}

/** The nearest of `candidates` within `tolerance` of `t`, else `t` itself. */
export function snapTo(t: number, candidates: readonly number[], tolerance: number): number {
  let best = t;
  let distance = tolerance;
  for (const c of candidates) {
    const d = Math.abs(c - t);
    if (d <= distance) {
      best = c;
      distance = d;
    }
  }
  return best;
}

/** How far the composer's strip reaches on each side of the clip, at least and at most: the clip's own length between. */
export const COMPOSER_PAD_MIN_SECONDS = 10;
export const COMPOSER_PAD_MAX_SECONDS = 60;

/**
 * The stretch of video the composer's strip shows: the clip with as much
 * again on each side (10 s at least, a minute at most), inside the video, so
 * the clip takes about a third of the strip and its handles are big targets.
 */
export function composerWindow(range: { start: number; end: number }, duration: number | null, pad?: number): { from: number; to: number } {
  const side = pad ?? Math.min(COMPOSER_PAD_MAX_SECONDS, Math.max(COMPOSER_PAD_MIN_SECONDS, range.end - range.start));
  const from = Math.max(0, range.start - side);
  const to = duration !== null ? Math.min(duration, range.end + side) : range.end + side;
  return { from, to: Math.max(to, from + 1) };
}

/** Room a recording's strip keeps ahead of the clip's end, at least: the end runs on into it. */
export const RECORDING_AHEAD_MIN_SECONDS = 30;

/**
 * The strip's stretch while a clip is being recorded (its end running on with
 * the footage): the usual room before the start, and room ahead of the end for
 * the recording to run into, so the end sits about three fifths along and the
 * strip moves seldom (each move is a glide and frames to read), further each
 * time as the clip grows.
 */
export function recordingWindow(range: { start: number; end: number }, duration: number | null): { from: number; to: number } {
  const before = Math.min(COMPOSER_PAD_MAX_SECONDS, Math.max(COMPOSER_PAD_MIN_SECONDS, range.end - range.start));
  const from = Math.max(0, range.start - before);
  const ahead = Math.max(RECORDING_AHEAD_MIN_SECONDS, (range.end - from) * (2 / 3));
  const to = duration !== null ? Math.min(duration, range.end + ahead) : range.end + ahead;
  return { from, to: Math.max(to, from + 1) };
}

/**
 * Whether the strip should move to keep the clip in view: an edge is outside
 * the stretch shown, or within `margin` of its span from an end (where the
 * video goes on past it). The strip moves only then, not after every drag.
 */
export function composerWindowStale(range: { start: number; end: number }, win: { from: number; to: number }, duration: number | null, margin = 0.08): boolean {
  const room = (win.to - win.from) * margin;
  const roomBefore = win.from > 0 ? room : 0;
  const roomAfter = duration === null || win.to < duration ? room : 0;
  return range.start < win.from + roomBefore || range.end > win.to - roomAfter;
}

/** A play on the axis, as far as the clock needs it. */
export interface ClockPlay {
  event: Pick<PlayByPlayEvent, "period" | "gameClockTime">;
  time: number;
}

/** A whistle on the axis (possession.ts PossessionWhistle): the clock stopped, its reading then, and when it started again. */
export interface ClockWhistle {
  period: number;
  stop: number;
  start: number | null;
  clock: string;
}

const clockOf = (raw: string): number => clockSeconds({ gameClockTime: raw });

/**
 * The game clock, in seconds left in `period`, at second `t` of the video;
 * null when the feed keeps no clock there. Where the feed keeps the clock's
 * stops and starts it reads them (a stopped clock stands still, a running one
 * counts down from where it started); otherwise it counts down from the play
 * before, never below the play after.
 */
export function clockAt(t: number, period: number, plays: readonly ClockPlay[], whistles: readonly ClockWhistle[] = []): number | null {
  const ws = whistles.filter((w) => w.period === period && clockOf(w.clock) >= 0).sort((a, b) => a.stop - b.stop);
  if (ws.length > 0) {
    const stopped = ws.find((w) => w.stop <= t && (w.start === null || t <= w.start));
    if (stopped) return clockOf(stopped.clock);
    const running = [...ws].reverse().find((w) => w.start !== null && w.start <= t);
    const next = ws.find((w) => w.stop > t);
    if (running) {
      const c = clockOf(running.clock) - (t - running.start!);
      return Math.max(next ? clockOf(next.clock) : 0, Math.round(c));
    }
    // Before the period's first whistle: counting down to it.
    if (next) return Math.max(0, Math.round(clockOf(next.clock) + (next.stop - t)));
  }
  const clocked = plays.filter((p) => p.event.period === period && clockSeconds(p.event) >= 0).sort((a, b) => a.time - b.time);
  if (clocked.length === 0) return null;
  let before: ClockPlay | null = null;
  let after: ClockPlay | null = null;
  for (const p of clocked) {
    if (p.time <= t) before = p;
    else {
      after = p;
      break;
    }
  }
  if (before) {
    const from = clockSeconds(before.event);
    const c = from - (t - before.time);
    return Math.round(Math.min(from, Math.max(after ? clockSeconds(after.event) : 0, c)));
  }
  return Math.max(0, Math.round(clockSeconds(after!.event) + (after!.time - t)));
}

/**
 * Where a second of the video is in the game, from the plays alone (no
 * timeline at hand: the playlist editor): the period of the play before it
 * (else the one after) and the clock there; null with no plays placed.
 */
export function gameClockAt(t: number, plays: readonly ClockPlay[], whistles: readonly ClockWhistle[] = []): { period: number; clock: number | null } | null {
  let before: ClockPlay | null = null;
  let after: ClockPlay | null = null;
  for (const p of plays) {
    if (p.time <= t && (!before || p.time > before.time)) before = p;
    if (p.time > t && (!after || p.time < after.time)) after = p;
  }
  const period = (before ?? after)?.event.period;
  if (period === undefined) return null;
  return { period, clock: clockAt(t, period, plays, whistles) };
}

/** A clock reading the way a broadcast shows it: "4:52", "0:07". */
export function clockWords(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A clip's length: "31 s" under a minute, "1:05" from there. */
export function lengthWords(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return s < 60 ? `${s} s` : clockWords(s);
}

/**
 * Where a clip runs, in the game's own terms: "Q2 4:52 → 4:09 · 31 s"; the
 * period at each end when it crosses one ("Q1 0:12 → Q2 9:48 · 50 s"); the
 * period and the length where the feed keeps no clock ("Q2 · 31 s").
 */
export function clipRangeWords(
  range: { start: number; end: number },
  where: { periodAt: (t: number) => number | null; clockAt: (t: number, period: number) => number | null },
): string {
  const length = lengthWords(range.end - range.start);
  const p1 = where.periodAt(range.start);
  const p2 = where.periodAt(range.end);
  if (p1 === null) return length;
  const c1 = where.clockAt(range.start, p1);
  const c2 = p2 === null ? null : where.clockAt(range.end, p2);
  if (c1 === null || c2 === null) return `${periodLabel(p1)} · ${length}`;
  const to = p2 !== p1 && p2 !== null ? `${periodLabel(p2)} ${clockWords(c2)}` : clockWords(c2);
  return `${periodLabel(p1)} ${clockWords(c1)} → ${to} · ${length}`;
}

/**
 * A game's plays (in game order) with the coach's own clips among them, where
 * there are no video times to go by (Add clips, Teams Plays): each clip after
 * its anchor (its key play, which is where the stretch ends) and after the
 * plays logged at the same moment (an assist after its basket), so a clip
 * sits where it ends, as in the game view. When that place isn't listed, it
 * goes before the next play listed after it; a clip whose anchor isn't among
 * the game's plays goes last. Clips with the same place keep their order.
 */
export function withClipsByAnchor<P, C extends { clip: Pick<CustomClip, "anchorEventId"> }>(
  allPlays: readonly Pick<PlayByPlayEvent, "eventId" | "period" | "gameClockTime">[],
  listed: readonly P[],
  playIdOf: (p: P) => number,
  clips: readonly C[],
): (P | C)[] {
  const order = new Map(allPlays.map((e, i) => [e.eventId, i]));
  /** The last play of the anchor's moment: the anchor and the plays after it on the same clock. */
  const slot = (c: C): number => {
    const i = c.clip.anchorEventId !== null ? order.get(c.clip.anchorEventId) : undefined;
    if (i === undefined) return Infinity;
    const a = allPlays[i];
    let j = i;
    if (!a.gameClockTime) return j;
    while (j + 1 < allPlays.length && allPlays[j + 1].period === a.period && allPlays[j + 1].gameClockTime === a.gameClockTime) j++;
    return j;
  };
  const pending = [...clips].map((c, i) => ({ c, i, at: slot(c) })).sort((a, b) => a.at - b.at || a.i - b.i);
  const out: (P | C)[] = [];
  let k = 0;
  for (const p of listed) {
    const here = order.get(playIdOf(p)) ?? Infinity;
    while (k < pending.length && pending[k].at < here) out.push(pending[k++].c);
    out.push(p);
  }
  while (k < pending.length) out.push(pending[k++].c);
  return out;
}

/**
 * What a clip is called in a list: its name; else, in the coach's lists, its
 * labels (what the coach said about it; a key play is only a guess); else
 * its key play's kind ("3PT made", custom-clip.ts keyPlayOf), as that play's
 * own row is called; else "Clip". Players' lists and reports pass no labels.
 */
export function customClipTitle(clip: Pick<CustomClip, "name">, keyPlayWords: string | null = null, labelNames: readonly string[] = []): string {
  const name = clip.name?.trim();
  if (name) return name;
  if (labelNames.length > 0) return labelNames.join(", ");
  if (keyPlayWords) return keyPlayWords;
  return "Clip";
}

/** Someone in a clip under the key the filters know players by (clip-filters.ts playerKey). */
export function filterKeyOf(p: CustomClipPerson): string {
  return p.source === "profixio" ? `px:${p.playerId}` : `id:${p.playerId}`;
}

/** The people of a play, in a clip's own form (lib/events.ts personKey's ids). */
export function personOf(e: Pick<PlayByPlayEvent, "player">): CustomClipPerson | null {
  const p = e.player;
  if (!p || !Number.isFinite(p.playerId) || p.playerId <= 0) return null;
  const name = `${p.firstName ?? ""} ${p.familyName ?? ""}`.trim();
  const team = p.teamNumber === 2 ? 2 : 1;
  return { teamNumber: team, playerId: p.playerId, pno: p.pno ? Number(p.pno) || null : null, name, ...(p.source === "profixio" ? { source: "profixio" as const } : {}) };
}
