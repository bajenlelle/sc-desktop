/**
 * Clip time math: where an event sits in the video, and the export window
 * around it. This decides which frames end up in every exported MP4 and every
 * shipped clip — previously four hand-copied implementations in the desktop
 * app.
 */

import type { SyncPoint } from "../types/match";

type Sync = { syncVideoTime: number; syncRealWorldTime: string };

/** A period's sync and the period it belongs to (1 = the game's Q1 sync point). */
function periodSync(sync: SyncPoint, period?: number | null): { sync: Sync; period: number } {
  let chosen: Sync = sync;
  let chosenPeriod = 1;
  if (!sync.periods || period == null || !Number.isFinite(period)) return { sync: chosen, period: chosenPeriod };
  for (const [key, ps] of Object.entries(sync.periods)) {
    const p = Number(key);
    if (Number.isInteger(p) && p > chosenPeriod && p <= period) {
      chosen = ps;
      chosenPeriod = p;
    }
  }
  return { sync: chosen, period: chosenPeriod };
}

/**
 * The sync a period's plays are placed with: the period's own (a video that
 * skips the breaks syncs each quarter), else the nearest earlier period's,
 * else the game's Q1 sync point.
 */
export function syncForPeriod(sync: SyncPoint, period?: number | null): Sync {
  return periodSync(sync, period).sync;
}

/**
 * The sync a play is placed with: its period's (syncForPeriod), unless a cut
 * in the video (SyncPoint.cuts) lies at or before the play and in that
 * period or later; the latest such cut places it then.
 */
export function syncForEvent(
  sync: SyncPoint,
  event: { realWorldTime?: string | null; period?: number | null },
): Sync {
  const base = periodSync(sync, event.period);
  if (!sync.cuts?.length || !event.realWorldTime) return base.sync;
  const at = new Date(event.realWorldTime).getTime();
  if (isNaN(at)) return base.sync;
  let chosen = base.sync;
  let chosenAt = -Infinity;
  for (const cut of sync.cuts) {
    if (cut.period < base.period) continue;
    const t = new Date(cut.syncRealWorldTime).getTime();
    if (isNaN(t) || t > at || t < chosenAt) continue;
    chosen = cut;
    chosenAt = t;
  }
  return chosen;
}

/** The play's own place in the video, when the coach gave it one ("Only this play"); null otherwise. */
export function ownVideoTime(event: { eventId?: number | null }, sync: SyncPoint): number | null {
  if (!sync.playTimes || event.eventId == null) return null;
  const own = sync.playTimes[String(event.eventId)];
  return typeof own === "number" && Number.isFinite(own) ? own : null;
}

/**
 * Seconds into the video for an event: its own place when the coach gave it
 * one (ownVideoTime), else derived from the match's realtime
 * sync point (its period's own when the video skips the breaks, or a cut's
 * inside a quarter: syncForEvent). Null when
 * either timestamp is missing or unparseable. A moment that isn't a play
 * (a period's start, a timeout) is asked for without an event id.
 */
export function computeVideoTime(
  event: { realWorldTime?: string | null; period?: number | null; eventId?: number | null },
  sync: SyncPoint,
): number | null {
  const own = ownVideoTime(event, sync);
  if (own !== null) return own;
  const s = syncForEvent(sync, event);
  if (!event.realWorldTime || !s.syncRealWorldTime) return null;
  const eventMs = new Date(event.realWorldTime).getTime();
  const syncMs = new Date(s.syncRealWorldTime).getTime();
  if (isNaN(eventMs) || isNaN(syncMs)) return null;
  return s.syncVideoTime + (eventMs - syncMs) / 1000;
}

/** Export window around an event time; start clamps at 0. */
export function clipBounds(
  videoTime: number,
  preRoll: number,
  postRoll: number,
  preRollOffset = 0,
  postRollOffset = 0,
): { start: number; end: number } {
  return {
    start: Math.max(0, videoTime - preRoll - preRollOffset),
    end: videoTime + postRoll + postRollOffset,
  };
}

/**
 * A place in a whole recording: "7:42", "1:32:10". Whole seconds, since an
 * hour of footage isn't read in tenths. What a coach types or scrubs to in
 * the video, as the player's own readout shows it.
 */
export function formatVideoTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

/**
 * A position within a clip for a scrubber or trim readout: "0:07.4",
 * "1:02.0". Tenths, because a play is decided in fractions of a second.
 */
export function formatClipTime(seconds: number): string {
  // Round first, so 59.96 reads 1:00.0 rather than 0:60.0.
  const s = Math.round(Math.max(0, seconds) * 10) / 10;
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(1).padStart(4, "0")}`;
}

/**
 * R2 object key for a shipped clip. pre/post are the EFFECTIVE totals
 * (base roll + per-clip offset); start is the computed in-video start second,
 * which depends on the match's sync point — so a re-synced game mints NEW
 * keys, and recipients' browser/CDN caches of the old URL can never serve the
 * old cut. Already-uploaded clips are addressed by this exact string — the
 * golden test pins the format, and the presign-upload edge function's
 * CLIP_KEY allowlist must accept every format ever shipped (keys without the
 * _s segment stay valid: older desktop builds still mint them).
 */
export function clipShipKey(
  matchId: string,
  eventId: number,
  pre: number,
  post: number,
  start: number,
): string {
  return `clips/${matchId}/${eventId}_pre${pre.toFixed(1)}_post${post.toFixed(1)}_s${start.toFixed(1)}.mp4`;
}

/**
 * The storage key of a coach's own clip (custom_clips; lib/custom-clip.ts)
 * shipped for players: "clips/<match>/c-<clip id>_s<start>_e<end>.mp4", the
 * window it was cut with, in the video's seconds. A clip has no play to count
 * a pre/post from: its start and end are the cut, so a changed range or a
 * resync mints a new key, as for a play. The presign-upload function and the
 * report's key check must accept it (CLIP_KEY, REPORT_CLIP_KEY).
 */
export function customClipShipKey(matchId: string, clipId: string, start: number, end: number): string {
  return `clips/${matchId}/c-${clipId}_s${start.toFixed(1)}_e${end.toFixed(1)}.mp4`;
}

/** The window a shipped custom clip was cut with, read back from its key; null for a play's key. */
export function shippedCustomWindow(r2Url: string): { start: number; end: number } | null {
  const m = /\/c-[0-9a-fA-F-]{36}_s(\d+(?:\.\d+)?)_e(\d+(?:\.\d+)?)\.mp4$/.exec(r2Url);
  return m ? { start: Number(m[1]), end: Number(m[2]) } : null;
}

/** The pre/post totals a shipped clip was cut with, read back from its key. */
export function shippedTotals(r2Url: string): { pre: number; post: number } | null {
  const m = /\/\d+_pre(-?\d+(?:\.\d+)?)_post(-?\d+(?:\.\d+)?)(?:_s\d+(?:\.\d+)?)?\.mp4$/.exec(r2Url);
  return m ? { pre: Number(m[1]), post: Number(m[2]) } : null;
}

/**
 * The in-video start a shipped clip was cut from, read back from its key
 * (clipShipKey's `_s` segment). Null for keys minted before that segment.
 */
export function shippedStart(r2Url: string): number | null {
  const m = /_s(\d+(?:\.\d+)?)\.mp4$/.exec(r2Url);
  return m ? Number(m[1]) : null;
}

/** Post-roll padding baked into shipped clips (desktop authoring default). */
export const CLIP_POST_ROLL_SECONDS = 3;

/**
 * Playback-side watched rule, shared by all three players: a clip counts as
 * watched once playback reaches 3 seconds before the end of the FILE — the
 * action is over by then, the rest is post-roll padding, and skipping ahead
 * at that point is the normal viewing behavior. Floored at 50% of the
 * duration so short clips can't register as watched moments after starting
 * (marking on play would let someone skim the list and register everything).
 */
export function isWatchedPosition(currentTime: number, duration: number): boolean {
  if (!duration || !Number.isFinite(duration) || duration <= 0) return false;
  return currentTime >= Math.max(duration - CLIP_POST_ROLL_SECONDS, duration * 0.5);
}
