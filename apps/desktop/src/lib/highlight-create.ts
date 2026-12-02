/**
 * Makes a highlight project's video: the plan (shared highlight-render.ts), its graphics (highlight-painter.ts),
 * then the app's own export at 9:16 with hard cuts and no music. Returns the saved file's path, or null when the
 * save panel was cancelled.
 */
import type { CropKeyframe } from "@scoutable/shared/lib/crop-path";
import type { HighlightCandidate } from "@scoutable/shared/lib/highlight-picks";
import {
  finalScore,
  HIGHLIGHT_END_CARD_SECONDS,
  highlightRenderPlan,
  type HighlightPlanGame,
  type HighlightPlanInput,
} from "@scoutable/shared/lib/highlight-render";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { exportPlaylist, type ExportOptions, type ExportSegment } from "@/lib/export";
import { highlightEndCardPng, highlightOverlayPng } from "@/lib/highlight-painter";

/** The end card's line, read with the wordmark under it. */
export const END_CARD_LINE = "Clipped automatically with";

/** A clip of the video: the play it's cut around, the stretch of its game's video and its pan. */
export interface HighlightClipInput {
  candidate: HighlightCandidate;
  match: StoredMatch;
  /** Source seconds. */
  window: { start: number; end: number };
  keyframes: CropKeyframe[];
}

export interface CreateHighlightArgs {
  clips: HighlightClipInput[];
  /** The player's line per game ("22 pts · 6 reb"), for the hook. */
  lines: ReadonlyMap<string, string>;
  player: { name: string; number: string | null };
  watermark: boolean;
  opts?: Pick<ExportOptions, "onProgress" | "signal" | "onPathChosen">;
}

/** The video's segments: every clip with its graphics, then the end card. Throws when no clip can be placed. */
export async function buildHighlightSegments({ clips, lines, player }: Omit<CreateHighlightArgs, "watermark" | "opts">): Promise<{ segments: ExportSegment[]; clips: number; seconds: number }> {
  const inputs: HighlightPlanInput[] = clips.map((c) => ({ candidate: c.candidate, window: c.window, cropKeyframes: c.keyframes }));
  const games = new Map<string, HighlightPlanGame>();
  for (const c of clips) {
    const m = c.match;
    if (games.has(m.id) || !m.syncPoint || !m.videoUrl) continue;
    games.set(m.id, {
      id: m.id,
      homeTeam: m.homeTeam.name,
      awayTeam: m.awayTeam.name,
      videoPath: m.videoUrl,
      syncPoint: m.syncPoint,
      line: lines.get(m.id) ?? "",
      finalScore: finalScore(m.events),
    });
  }
  const plan = highlightRenderPlan(inputs, games, player);
  if (plan.length === 0) throw new Error("None of these plays can be found in their game's video.");

  const overlays = await Promise.all(plan.map((c) => highlightOverlayPng(c.overlay)));
  const endCard = await highlightEndCardPng(END_CARD_LINE);
  const segments: ExportSegment[] = [
    ...plan.map((c, i): ExportSegment => ({
      kind: "clip",
      videoPath: c.videoPath,
      matchId: c.matchId,
      event: c.anchor,
      syncPoint: c.syncPoint,
      preRollOffset: c.preRollOffset,
      postRollOffset: c.postRollOffset,
      cropKeyframes: c.cropKeyframes,
      overlays: [{ pngBase64: overlays[i] }],
    })),
    { kind: "image", pngBase64: endCard, durationSeconds: HIGHLIGHT_END_CARD_SECONDS },
  ];
  const seconds = plan.reduce((s, c) => s + c.preRollOffset + c.postRollOffset, HIGHLIGHT_END_CARD_SECONDS);
  return { segments, clips: plan.length, seconds };
}


export async function createHighlightVideo({ watermark, opts, ...args }: CreateHighlightArgs & { title: string }): Promise<{ path: string | null; clips: number; seconds: number }> {
  const { segments, clips, seconds } = await buildHighlightSegments(args);
  const path = await exportPlaylist(segments, 0, 0, args.title, watermark, true, { ...opts, hardCuts: true });
  return { path, clips, seconds };
}
