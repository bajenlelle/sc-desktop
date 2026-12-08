/**
 * What the players' watch view tells about a clip beyond its play: the score
 * it left, who scored, how far out a shot was, and whether the signed-in
 * player made the play or was on the court for it. Pure — the web's watch
 * view draws what this works out.
 */
import type { PlayByPlayEvent } from "../types/match";
import { chartShot, metresFromBasket } from "./game-shots";
import { personKey } from "./events";

export interface ScoreAfter {
  home: number;
  away: number;
  /** The side that scored on this play (1 home, 2 away), null when nobody did. */
  scored: 1 | 2 | null;
  points: number;
}

const POINTS: Record<string, number> = { "2pt": 2, "3pt": 3, freethrow: 1 };

/** The running score after the play, and who it went up for. Null when the feed has no running score. */
export function scoreAfter(e: PlayByPlayEvent): ScoreAfter | null {
  if (typeof e.scoreHome !== "number" || typeof e.scoreAway !== "number") return null;
  const points = e.isSuccessful === 1 ? (POINTS[e.type] ?? 0) : 0;
  const side = e.player?.teamNumber ?? e.eventTeam?.teamNumber;
  const scored = points > 0 && (side === 1 || side === 2) ? side : null;
  return { home: e.scoreHome, away: e.scoreAway, scored, points: scored ? points : 0 };
}

export interface ShotSpot {
  /** On a half court with the basket at the left: x 0–50 along the length, y 0–100 across. */
  x: number;
  y: number;
  made: boolean;
  /** Metres from the basket, one decimal. */
  metres: number;
}

/** Where a field goal was taken, for the little court on the play card. Null for other plays or without a position. */
export function shotSpot(e: PlayByPlayEvent): ShotSpot | null {
  const s = chartShot(e);
  if (!s) return null;
  return { x: s.x, y: s.y, made: s.made, metres: Math.round(metresFromBasket(s.x, s.y) * 10) / 10 };
}

export type MyPart = "actor" | "court";

/**
 * The signed-in player's part in a play: they made it, or they were on the
 * court for it (the feed's line-up at that moment). `personId` is their
 * league person id, as `personKey` writes it.
 */
export function myPart(e: PlayByPlayEvent, personId: string | null | undefined): MyPart | null {
  if (!personId) return null;
  if (personKey(e) === personId) return "actor";
  const id = Number(personId);
  if (!Number.isFinite(id)) return null;
  if (e.onCourtHome?.includes(id) || e.onCourtAway?.includes(id)) return "court";
  return null;
}

/**
 * How the story bar draws a playlist: one segment per clip, or, past `max`
 * items, one line with marks (segments thinner than a few pixels stop
 * reading as steps).
 */
export function storyBarMode(count: number, max = 36): "segments" | "line" {
  return count > max ? "line" : "segments";
}
