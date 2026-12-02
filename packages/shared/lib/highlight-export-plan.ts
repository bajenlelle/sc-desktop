/**
 * A highlight project as the video to render, before anything is painted: each clip's stretch of its game's
 * video (absolute source seconds, as the project keeps them), its pan when the video is 9:16, its slow sections
 * and held frames, what is drawn over it, then the end card.
 *
 * What is drawn over the clips follows the project's kind: a game recap opens on the hook (the player's line and
 * name) and labels every other play, a season mix only has the hook, a single play only its label. A clip cut by
 * hand (no play) gets nothing drawn over it.
 *
 * The plan is as long as the preview's sequence of the same project (highlight-sequence.ts), plus the end card:
 * both cut each clip with clip-timeline.ts. Pure: the desktop paints and renders it (lib/highlight-export.ts).
 */
import type { ClipDrawing } from "./clip-drawing";
import { segmentTimeline, type SlowSection } from "./clip-timeline";
import type { CropKeyframe } from "./crop-path";
import type { HighlightCandidate } from "./highlight-picks";
import { clipKeyframes, type HighlightFormat, type HighlightPreset, type HighlightProjectDoc } from "./highlight-project";
import { hookOverlay, labelOverlay, type HighlightOverlay, type HookGame } from "./highlight-render";
import type { SequenceItem } from "./highlight-sequence";

/** A game the plan can cut from: its video on this computer (null when it isn't here) and what the hook shows. */
export interface PlanGame extends HookGame {
  id: string;
  videoPath: string | null;
}

export type PlannedSegment =
  | {
      kind: "clip";
      itemId: string;
      matchId: string;
      videoPath: string;
      start: number;
      end: number;
      /** The pan; empty in 16:9, where the whole frame shows. */
      cropKeyframes: CropKeyframe[];
      drawings: ClipDrawing[];
      slows: SlowSection[];
      overlay: HighlightOverlay | null;
    }
  | { kind: "text"; itemId: string; text: string; seconds: number }
  | { kind: "end"; line: string; seconds: number };

export interface HighlightPlan {
  format: HighlightFormat;
  hardCuts: boolean;
  segments: PlannedSegment[];
  /** Clips left out because their game's video isn't on this computer (or the game is gone). */
  missing: number;
  /** How long the video is. */
  seconds: number;
}

/** Which overlays each kind of video carries. */
export const KIND_OVERLAYS: Record<HighlightPreset, { hook: boolean; labels: boolean }> = {
  game_recap: { hook: true, labels: true },
  single_play: { hook: false, labels: true },
  mix: { hook: true, labels: false },
  recruiting: { hook: false, labels: false },
  team_recap: { hook: false, labels: true },
  potg: { hook: true, labels: false },
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function resolveProject(
  doc: HighlightProjectDoc,
  ctx: {
    games: ReadonlyMap<string, PlanGame>;
    candidateOf: (playKey: string) => HighlightCandidate | undefined;
    player: { name: string; number: string | null };
    endCard: { line: string; seconds: number };
  },
): HighlightPlan {
  const rules = KIND_OVERLAYS[doc.preset];
  const vertical = doc.format === "9:16";
  const segments: PlannedSegment[] = [];
  let missing = 0;
  let hooked = false;
  let seconds = 0;
  for (const item of doc.items) {
    if (item.kind === "card") {
      // Cards other than text are drawn by painters that come with them; a text card renders through the export's own.
      if (item.card.type === "text" && item.seconds > 0) {
        segments.push({ kind: "text", itemId: item.id, text: item.card.text, seconds: item.seconds });
        seconds += item.seconds;
      }
      continue;
    }
    const game = ctx.games.get(item.source.matchId);
    if (!game?.videoPath) {
      missing++;
      continue;
    }
    if (!(item.out > item.in)) continue;
    const candidate = item.source.playKey ? ctx.candidateOf(item.source.playKey) : undefined;
    let overlay: HighlightOverlay | null = null;
    if (candidate) {
      if (rules.hook && !hooked) overlay = hookOverlay(candidate, game, ctx.player);
      else if (rules.labels) overlay = labelOverlay(candidate);
      hooked = true;
    }
    const drawings = item.drawings ?? [];
    const slows = item.slows ?? [];
    segments.push({
      kind: "clip",
      itemId: item.id,
      matchId: item.source.matchId,
      videoPath: game.videoPath,
      start: item.in,
      end: item.out,
      cropKeyframes: vertical ? clipKeyframes(item) : [],
      drawings,
      slows,
      overlay,
    });
    seconds += segmentTimeline(drawings, slows, item.in, item.out).duration;
  }
  if (segments.some((s) => s.kind === "clip")) {
    segments.push({ kind: "end", line: ctx.endCard.line, seconds: ctx.endCard.seconds });
    seconds += ctx.endCard.seconds;
  }
  return { format: doc.format, hardCuts: doc.transitions === "cut", segments, missing, seconds: r3(seconds) };
}

/** The id the end card has in the preview's sequence. */
export const END_CARD_ID = "end-card";

/** The plan as the preview plays it: the same clips, cards and end card, in the same order and length. */
export function planSequenceItems(plan: HighlightPlan): SequenceItem[] {
  return plan.segments.map((s): SequenceItem => {
    if (s.kind === "clip") return { kind: "clip", id: s.itemId, file: s.videoPath, in: s.start, out: s.end, slows: s.slows, drawings: s.drawings };
    return { kind: "card", id: s.kind === "text" ? s.itemId : END_CARD_ID, seconds: s.seconds };
  });
}
