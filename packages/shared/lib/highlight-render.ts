/**
 * What is drawn over a player's highlight clips, before anything is painted.
 *
 * The shape (2026-11-27, from the hand-made template in player-highlights/): the first play is the hook and
 * carries the player's line and name from frame 0; every other play carries a small label like its row in the app
 * ("Q1 05:43 · 2PT made · 13–15"); the video ends on a short end card. A project's plan
 * (highlight-export-plan.ts) decides which clip gets which.
 *
 * Pure: the desktop paints the overlays (lib/highlight-painter.ts).
 */
import type { PlayByPlayEvent } from "../types/match";
import { playClock, playerName } from "./events";
import type { HighlightCandidate, HighlightKind } from "./highlight-picks";

export type HighlightOverlay =
  | { kind: "hook"; line: string; who: string }
  | { kind: "label"; clock: string; play: string; score: string | null; kindOf: HighlightKind };

/** What the hook shows of the clip's game. */
export interface HookGame {
  homeTeam: string;
  awayTeam: string;
  /** The player's line in the game: "22 pts · 6 reb". */
  line: string;
  /** The final score, "76–59", when the feed has one. */
  finalScore: string | null;
}

/** "Dunk", "3PT made", "Steal + layup": what a label says the play is. */
export function playLabel(c: HighlightCandidate): string {
  const shot = c.kind === "dunk" ? "Dunk" : c.kind === "three" ? "3PT made" : c.kind === "two" ? "2PT made" : c.kind === "block" ? "Block" : "Steal";
  const name = c.events.length > 1 ? `Steal + ${shot === "Dunk" ? "dunk" : "basket"}` : shot;
  return c.andOne ? `${name}, and one` : name;
}

/** The score after the play, the player's team's side first: "13–15" becomes "15–13" for the away team. */
export function playScore(e: PlayByPlayEvent): string | null {
  if (e.scoreHome == null || e.scoreAway == null) return null;
  const away = e.player?.teamNumber === 2;
  return away ? `${e.scoreAway}–${e.scoreHome}` : `${e.scoreHome}–${e.scoreAway}`;
}

/** The last running score in a game's plays, "home–away". */
export function finalScore(events: PlayByPlayEvent[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.scoreHome != null && e.scoreAway != null && (e.scoreHome > 0 || e.scoreAway > 0)) return `${e.scoreHome}–${e.scoreAway}`;
  }
  return null;
}

const firstWord = (team: string) => team.split(" ")[0];

/** The hook: the player's line, and who they are with the game's result. */
export function hookOverlay(c: HighlightCandidate | undefined, game: HookGame, player: { name: string; number: string | null }): HighlightOverlay {
  const who = `${player.number ? `#${player.number} ` : ""}${player.name || (c ? playerName(c.anchor) : "")}`;
  return { kind: "hook", line: game.line, who: [who, `${firstWord(game.homeTeam)} ${game.finalScore ?? "–"} ${firstWord(game.awayTeam)}`].join(" · ") };
}

/** A play's label, like its row in the app. */
export function labelOverlay(c: HighlightCandidate, opts: { withPlayer?: boolean } = {}): HighlightOverlay {
  const anchor = c.anchor;
  const who = opts.withPlayer && anchor.player ? `${anchor.player.pno ? `#${anchor.player.pno} ` : ""}${anchor.player.familyName || playerName(anchor)}` : null;
  return {
    kind: "label",
    // "Q2 05:43", or just "Q2" when the protocol has no game clock.
    clock: playClock(anchor),
    // A team's video says whose play it is: "#7 Ibo 2PT made".
    play: who ? `${who} ${playLabel(c)}` : playLabel(c),
    score: playScore(anchor),
    kindOf: c.kind,
  };
}

/** How long the end card shows. */
export const HIGHLIGHT_END_CARD_SECONDS = 2;
