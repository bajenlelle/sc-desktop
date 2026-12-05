/**
 * A highlight project made into a video: its plan (shared highlight-export-plan.ts), the plan's graphics painted
 * (highlight-painter.ts), then the app's own export, each clip cut at its own seconds (`range` segments).
 *
 * A video saved here is remembered for the session by its content key (the key Send to phone looks links up by),
 * so sending the same video to the phone uploads that file instead of rendering it again. The native side lets
 * the upload read it (ExportedFiles in src-tauri/src/lib.rs).
 */
import type { HighlightCandidate } from "@scoutable/shared/lib/highlight-picks";
import { resolveProject, type HighlightPlan, type PlannedMusic, type PlanGame } from "@scoutable/shared/lib/highlight-export-plan";
import type { HighlightProjectDoc } from "@scoutable/shared/lib/highlight-project";
import { finalScore, HIGHLIGHT_END_CARD_SECONDS } from "@scoutable/shared/lib/highlight-render";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { dropClipsOutsideVideos, exportPlaylist, type ExportOptions, type ExportSegment } from "@/lib/export";
import { shareContentKey } from "@/lib/highlight-share";
import { highlightCardPng, highlightEndCardPng, highlightOverlayPng, highlightTextPng } from "@/lib/highlight-painter";

/** The end card's line, read with the wordmark under it. */
export const END_CARD_LINE = "Clipped automatically with";

/** The project's plan against the games on this computer. */
export function projectPlan(
  doc: HighlightProjectDoc,
  ctx: {
    matchById: ReadonlyMap<string, StoredMatch>;
    missingVideo: ReadonlySet<string>;
    candidateByKey: ReadonlyMap<string, HighlightCandidate>;
    /** The subject's line per game ("22 pts · 6 reb"). */
    lines: ReadonlyMap<string, string>;
    /** The end card after the last clip; on unless said (a playlist's video without the watermark has none). */
    endCard?: boolean;
  },
): HighlightPlan {
  const games = new Map<string, PlanGame>();
  for (const g of doc.games) {
    const m = ctx.matchById.get(g.matchId);
    if (!m) continue;
    games.set(m.id, {
      id: m.id,
      videoPath: m.videoUrl && !ctx.missingVideo.has(m.id) ? m.videoUrl : null,
      homeTeam: m.homeTeam.name,
      awayTeam: m.awayTeam.name,
      line: ctx.lines.get(m.id) ?? "",
      finalScore: finalScore(m.events),
    });
  }
  const player =
    doc.subject.kind === "player"
      ? { name: doc.subject.name, number: doc.subject.number }
      : doc.subject.kind === "team"
        ? { name: doc.subject.teamName, number: null }
        : { name: "", number: null };
  return resolveProject(doc, {
    games,
    candidateOf: (k) => ctx.candidateByKey.get(k),
    player,
    endCard: ctx.endCard === false ? null : { line: END_CARD_LINE, seconds: HIGHLIGHT_END_CARD_SECONDS },
  });
}

/** The plan as export segments, its graphics painted. Throws when it has no clip. */
export async function planSegments(plan: HighlightPlan): Promise<ExportSegment[]> {
  if (!plan.segments.some((s) => s.kind === "clip")) throw new Error("None of these clips can be found in their game's video.");
  const painted = new Map<string, Promise<string>>();
  const paint = (key: string, draw: () => Promise<string>) => {
    if (!painted.has(key)) painted.set(key, draw());
    return painted.get(key)!;
  };
  return Promise.all(
    plan.segments.map(async (s): Promise<ExportSegment> => {
      const f = plan.format;
      if (s.kind === "card") return { kind: "image", pngBase64: await paint(`card|${f}|${JSON.stringify(s.card)}`, () => highlightCardPng(s.card, f)), durationSeconds: s.seconds };
      if (s.kind === "end") return { kind: "image", pngBase64: await paint(`end|${f}|${s.line}`, () => highlightEndCardPng(s.line, f)), durationSeconds: s.seconds, unmarked: true };
      const overlay = s.overlay;
      const png = overlay ? await paint(`${f}|${JSON.stringify(overlay)}`, () => highlightOverlayPng(overlay, f)) : null;
      const texts = await Promise.all(
        s.texts.map(async (t) => ({ pngBase64: await paint(`text|${f}|${t.pos}|${t.text}`, () => highlightTextPng(t.text, t.pos, f)), from: t.from, to: t.to })),
      );
      return {
        kind: "range",
        videoPath: s.videoPath,
        matchId: s.matchId,
        start: s.start,
        end: s.end,
        volume: s.volume,
        cropKeyframes: s.cropKeyframes,
        zooms: s.zooms,
        drawings: s.drawings,
        slowMotion: s.slows,
        overlays: [...(png ? [{ pngBase64: png }] : []), ...texts],
      };
    }),
  );
}

/** Videos saved this session, by content key. */
const saved = new Map<string, string>();

/** A saved file of exactly this video, for Send to phone. */
export function savedRender(contentKey: string): string | undefined {
  return saved.get(contentKey);
}

/** Renders the segments to a file the user picks; null when the save panel was cancelled. */
export async function saveHighlightVideo(args: {
  segments: ExportSegment[];
  title: string;
  watermark: boolean;
  vertical: boolean;
  hardCuts: boolean;
  music: PlannedMusic | null;
  opts?: Pick<ExportOptions, "onProgress" | "signal" | "onPathChosen">;
}): Promise<string | null> {
  // What renders is what's inside the videos: the key must be of that, the key Send to phone computes too.
  const { kept } = await dropClipsOutsideVideos(args.segments, 0, 0);
  const path = await exportPlaylist(kept, 0, 0, args.title, args.watermark, args.vertical, { ...args.opts, hardCuts: args.hardCuts, music: args.music });
  if (path) saved.set(shareContentKey(kept, 0, 0, args.vertical, { watermark: args.watermark, music: args.music }), path);
  return path;
}
