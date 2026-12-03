/**
 * When the mobile app points a player to My highlights: a card at the moment
 * they finish a playlist with their own plays in it ("You're in 3 of these
 * clips"), and a "New" label on the sidebar row until they first open the
 * screen. Rules from the research on in-app prompts (a value moment, personal,
 * rare, easy to wave away): once a session, two weeks apart, three times in
 * all, never again after two "Not now"s or once My highlights has been opened
 * twice. Pure, so tested; the app keeps the memory per account on the device.
 */
import type { PlayByPlayEvent } from "../types/match";

export interface NudgeMemory {
  /** Times the card was shown. */
  shows: number;
  /** When it was last shown (ms). */
  lastShownAt: number | null;
  /** Times the player tapped Not now. */
  dismissals: number;
  /** Times the player opened My highlights (any way). */
  highlightsOpens: number;
}

export const NO_NUDGE_MEMORY: NudgeMemory = { shows: 0, lastShownAt: null, dismissals: 0, highlightsOpens: 0 };

export const NUDGE_MAX_SHOWS = 3;
export const NUDGE_MAX_DISMISSALS = 2;
export const NUDGE_OPENS_ENOUGH = 2;
export const NUDGE_GAP_MS = 14 * 24 * 60 * 60 * 1000;
/** The card needs at least this many of the player's own clips in the playlist. */
export const NUDGE_MIN_CLIPS = 2;

/** Whether the card may show now; `shownThisSession` is the app's own once-a-session flag. */
export function canShowNudge(m: NudgeMemory, now: number, shownThisSession: boolean): boolean {
  if (shownThisSession) return false;
  if (m.shows >= NUDGE_MAX_SHOWS || m.dismissals >= NUDGE_MAX_DISMISSALS || m.highlightsOpens >= NUDGE_OPENS_ENOUGH) return false;
  return m.lastShownAt === null || now - m.lastShownAt >= NUDGE_GAP_MS;
}

export function nudgeShown(m: NudgeMemory, now: number): NudgeMemory {
  return { ...m, shows: m.shows + 1, lastShownAt: now };
}

export function nudgeDismissed(m: NudgeMemory): NudgeMemory {
  return { ...m, dismissals: m.dismissals + 1 };
}

export function highlightsOpened(m: NudgeMemory): NudgeMemory {
  return { ...m, highlightsOpens: m.highlightsOpens + 1 };
}

/** The sidebar's "New" label: until My highlights has been opened once. */
export function highlightsIsNew(m: NudgeMemory): boolean {
  return m.highlightsOpens === 0;
}

/** How many of the plays are the player's own (by the league feed's personId). */
export function clipsOfPlayer(events: readonly Pick<PlayByPlayEvent, "player">[], personId: string): number {
  return events.filter((e) => e.player && String(e.player.playerId) === personId).length;
}

/** A stored memory read back, tolerant of anything malformed (a fresh memory then). */
export function parseNudgeMemory(raw: string | null): NudgeMemory {
  if (!raw) return NO_NUDGE_MEMORY;
  try {
    const v = JSON.parse(raw) as Partial<NudgeMemory>;
    const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : 0);
    return {
      shows: n(v.shows),
      lastShownAt: typeof v.lastShownAt === "number" && Number.isFinite(v.lastShownAt) ? v.lastShownAt : null,
      dismissals: n(v.dismissals),
      highlightsOpens: n(v.highlightsOpens),
    };
  } catch {
    return NO_NUDGE_MEMORY;
  }
}
