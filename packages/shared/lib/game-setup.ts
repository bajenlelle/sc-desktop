/**
 * Where a game stands on the desktop's Details view (apps/desktop/src/pages/match-detail.tsx): the two steps a
 * game needs before its plays can be watched (a video that plays here, then a sync) and the one thing to do
 * next. Read from the same issues the Games page shows (lib/library-summary.ts), so both say the same.
 * Pure, no imports beyond shared logic.
 */
import type { StoredMatch, SyncPoint } from "../types/match";
import { gameIssues, type GameIssue, type VideoState } from "./library-summary";
import { joinNames } from "./sync-reach";
import type { PeriodRow } from "./period-sync";

/**
 * - no_video: nothing linked yet. missing / unreadable: the linked file can't be played here.
 * - checking: a file on this computer is still being looked for.
 * - not_synced: the video plays, the plays aren't placed in it yet.
 * - check: synced, but the summary says some plays may be in the wrong place.
 * - ready: nothing left to do.
 */
export type SetupStage = "no_video" | "missing" | "unreadable" | "checking" | "not_synced" | "check" | "ready";

/** done: nothing to do. next: the step to do now. waiting: comes after another. error: broken, the step to fix. */
export type StepState = "done" | "next" | "waiting" | "error";

export interface GameSetup {
  stage: SetupStage;
  video: StepState;
  sync: StepState;
  /** The worst reason to check the sync, when the stage is "check". */
  warning: GameIssue | null;
}

/**
 * The game's setup. `videoState` is how the probe found the file: "pending" while it looks, null for a game
 * with no video; a cloud or remote video counts as "ok".
 */
export function gameSetup(
  match: Pick<StoredMatch, "videoUrl" | "syncPoint" | "librarySummary" | "isDemo">,
  videoState: VideoState | "pending" | null,
): GameSetup {
  const synced = !!match.syncPoint;
  const syncAfterVideo: StepState = synced ? "done" : "waiting";
  if (!match.videoUrl) return { stage: "no_video", video: "next", sync: syncAfterVideo, warning: null };
  if (videoState === "missing" || videoState === "unreadable") return { stage: videoState, video: "error", sync: syncAfterVideo, warning: null };
  if (videoState === "pending" || videoState === null) return { stage: "checking", video: "waiting", sync: syncAfterVideo, warning: null };
  if (!synced) return { stage: "not_synced", video: "done", sync: "next", warning: null };
  const warning = gameIssues(match, "ok").find((i) => i.severity === "warning") ?? null;
  return { stage: warning ? "check" : "ready", video: "done", sync: "done", warning };
}

/** Two lengths this close are the same recording: containers round their durations differently. */
const SAME_LENGTH_S = 2;

export type RelinkVerdict = { kind: "same" } | { kind: "different"; deltaS: number } | { kind: "unknown" };

/**
 * A newly linked file against the one the sync was made on, by length (Final Cut's relink checks the same):
 * the same recording keeps its sync; another length (a re-export, a trimmed copy) may need it set again.
 * `deltaS` is the new file's length minus the old one's, so negative means shorter.
 */
export function relinkVerdict(beforeS: number | null | undefined, afterS: number | null | undefined): RelinkVerdict {
  if (beforeS == null || afterS == null || !(beforeS > 0) || !(afterS > 0)) return { kind: "unknown" };
  const deltaS = Math.round(afterS - beforeS);
  return Math.abs(afterS - beforeS) <= SAME_LENGTH_S ? { kind: "same" } : { kind: "different", deltaS };
}

const range = (rows: readonly PeriodRow[]) =>
  rows.length === 1 ? rows[0].name : `${rows[0].name}–${rows[rows.length - 1].name}`;

/**
 * One line on the quarters after the first, under the synced moment: "Q2–Q4 follow the tip-off" for a video
 * that holds the whole game, "Each quarter synced" or what is left for one that skips the breaks. Null for a
 * game with one period. `moment` names what the first quarter was synced on.
 */
export function syncSummary(sync: SyncPoint | null | undefined, rows: readonly PeriodRow[], moment: "tip-off" | "basket"): string | null {
  if (!sync || rows.length === 0) return null;
  if (sync.breaksCut !== true) return `${range(rows)} follow${rows.length === 1 ? "s" : ""} the ${moment}`;
  const set = rows.filter((r) => r.set);
  if (set.length === rows.length) return "Each quarter synced";
  if (set.length === 0) return "Quarters not set yet";
  const unset = rows.filter((r) => !r.set);
  const follows = [...new Set(unset.map((r) => r.follows))];
  const after = follows.length === 1 ? (follows[0] === 1 ? "Q1" : rows.find((r) => r.period === follows[0])?.name ?? "the one before") : "the one before";
  return `${joinNames(set.map((r) => r.name))} synced · ${joinNames(unset.map((r) => r.name))} follow${unset.length === 1 ? "s" : ""} ${after}`;
}
