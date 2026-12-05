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
import { pieceOutAt, pieceOutput, segmentTimeline, type SlowSection, type TimelinePiece } from "./clip-timeline";
import type { CropKeyframe } from "./crop-path";
import type { HighlightCandidate } from "./highlight-picks";
import type { ZoomSection } from "./highlight-zoom";
import { clipKeyframes, clipLevel, musicRange, type ClipGraphic, type ClipText, type HighlightCard, type HighlightClipItem, type HighlightFormat, type HighlightPreset, type HighlightProjectDoc } from "./highlight-project";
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
      /** Its zooms, in source seconds (the export rebases them onto the segment). */
      zooms: ZoomSection[];
      drawings: ClipDrawing[];
      slows: SlowSection[];
      overlay: HighlightOverlay | null;
      /** Text the user put on the clip: its source seconds (the preview) and its seconds of the rendered clip (the export). */
      texts: PlannedText[];
      /** The clip this is a slowed replay of; the replay's own id is `${of}~replay`. */
      replayOf?: string;
      /** Its sound, 0..1: the game's level, the clip's own, lowered under a song when asked. */
      volume: number;
    }
  /** A card of the video (intro, text): painted as a full frame for its seconds. */
  | { kind: "card"; itemId: string; card: HighlightCard; seconds: number }
  | { kind: "end"; line: string; seconds: number };

export interface PlannedText {
  id: string;
  text: string;
  pos: ClipText["pos"];
  /** Source seconds it shows between. */
  srcFrom: number;
  srcTo: number;
  /** Seconds of the rendered clip it shows between. */
  from: number;
  to: number;
}

/** The id a clip's replay has in the plan and the preview. */
export const replayId = (clipId: string) => `${clipId}~replay`;
/** The clip a plan or sequence id belongs to: a replay's is its clip's. */
export const clipIdOf = (id: string) => (id.endsWith("~replay") ? id.slice(0, -"~replay".length) : id);

/** Where source second `t` falls in a clip rendered from these pieces (segmentTimeline). */
export function renderedTimeOf(pieces: readonly TimelinePiece[], start: number, end: number, t: number): number {
  const at = Math.min(Math.max(t, start), end) - start;
  if (pieces.length === 0) return Math.round(at * 1000) / 1000;
  let out = 0;
  for (const p of pieces) {
    if (at <= p.to) return Math.round((out + pieceOutAt(p, Math.max(at, p.from) - p.from)) * 1000) / 1000;
    out += pieceOutput(p) + p.hold;
  }
  return Math.round(out * 1000) / 1000;
}

function plannedTexts(item: HighlightClipItem, pieces: readonly TimelinePiece[]): PlannedText[] {
  return (item.texts ?? [])
    .filter((x) => x.role === "text" && x.text.trim())
    .map((x) => {
      const srcFrom = Math.max(item.in, x.from ?? item.in);
      const srcTo = Math.min(item.out, x.to ?? item.out);
      return {
        id: x.id,
        text: x.text.trim(),
        pos: x.pos,
        srcFrom,
        srcTo,
        from: renderedTimeOf(pieces, item.in, item.out, srcFrom),
        to: renderedTimeOf(pieces, item.in, item.out, srcTo),
      };
    })
    .filter((x) => x.srcTo > x.srcFrom);
}

/** A song under the video. */
export interface PlannedMusic {
  path: string;
  /** Where in the song it starts playing, seconds. */
  startSeconds: number;
  /** How long it plays, seconds. */
  playSeconds: number;
  /** Where in the video it starts, seconds; 0 from the first frame. */
  delaySeconds: number;
  volume: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
}

export interface HighlightPlan {
  format: HighlightFormat;
  hardCuts: boolean;
  music: PlannedMusic | null;
  segments: PlannedSegment[];
  /** Clips left out because their game's video isn't on this computer (or the game is gone). */
  missing: number;
  /** How long the video is. */
  seconds: number;
}

/** Which overlays each kind of video carries. */
/** The kind's graphics, with the user's own choice of labels over its. */
export function labelRules(doc: HighlightProjectDoc): { hook: boolean; labels: boolean } {
  const rules = KIND_OVERLAYS[doc.preset];
  return doc.labels === undefined ? rules : { ...rules, labels: doc.labels };
}

export const KIND_OVERLAYS: Record<HighlightPreset, { hook: boolean; labels: boolean }> = {
  game_recap: { hook: true, labels: true },
  single_play: { hook: false, labels: true },
  mix: { hook: true, labels: false },
  recruiting: { hook: false, labels: false },
  team_recap: { hook: false, labels: true },
  // The card says who and how; the plays are labelled.
  potg: { hook: false, labels: true },
  // A playlist's clips: the coach's own words (its notes, copied as text) say what each is.
  custom: { hook: false, labels: false },
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The cards the video has painters for; an image or a stats card is left out until it has one. */
export const PAINTED_CARDS: ReadonlySet<HighlightCard["type"]> = new Set(["intro", "text", "potg", "result"]);

export function resolveProject(
  doc: HighlightProjectDoc,
  ctx: {
    games: ReadonlyMap<string, PlanGame>;
    candidateOf: (playKey: string) => HighlightCandidate | undefined;
    player: { name: string; number: string | null };
    /** The end card, or null for none (a playlist's video from a plan without the watermark). */
    endCard: { line: string; seconds: number } | null;
  },
): HighlightPlan {
  const rules = labelRules(doc);
  const vertical = doc.format === "9:16";
  const segments: PlannedSegment[] = [];
  let missing = 0;
  let hooked = false;
  // Each clip segment, where it is in the video: the song lowers the game only under it.
  const placed: { index: number; item: HighlightClipItem; from: number; to: number }[] = [];
  let seconds = 0;
  for (const item of doc.items) {
    if (item.kind === "card") {
      if (item.seconds > 0 && PAINTED_CARDS.has(item.card.type)) {
        segments.push({ kind: "card", itemId: item.id, card: item.card, seconds: item.seconds });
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
    // The kind's choice: the hook on its first play, labels on the rest (by the kind's rules); the user's own wins.
    let byKind: ClipGraphic = "none";
    if (candidate) {
      byKind = rules.hook && !hooked ? "hook" : rules.labels ? "label" : "none";
      hooked = true;
    }
    const graphic: ClipGraphic = item.graphic ?? (item.hideAuto ? "none" : byKind);
    let overlay: HighlightOverlay | null = null;
    if (graphic === "hook") overlay = hookOverlay(candidate, game, ctx.player);
    // A team's video says whose play it is.
    else if (graphic === "label" && candidate) overlay = labelOverlay(candidate, { withPlayer: doc.subject.kind !== "player" });
    // The user's own words for the hook or the label.
    const own = (item.texts ?? []).find((x) => (overlay?.kind === "hook" ? x.role === "hook" : x.role === "label"));
    if (overlay && own?.text.trim()) {
      overlay = overlay.kind === "hook" ? { ...overlay, line: own.text.trim(), who: own.sub?.trim() || overlay.who } : { ...overlay, play: own.text.trim() };
    }
    const drawings = item.drawings ?? [];
    const slows = item.slows ?? [];
    const timeline = segmentTimeline(drawings, slows, item.in, item.out, { ease: true });
    segments.push({
      kind: "clip",
      itemId: item.id,
      matchId: item.source.matchId,
      videoPath: game.videoPath,
      start: item.in,
      end: item.out,
      cropKeyframes: vertical ? clipKeyframes(item) : [],
      zooms: item.zooms ?? [],
      drawings,
      slows,
      overlay,
      texts: plannedTexts(item, timeline.pieces),
      volume: clipLevel(doc, item),
    });
    placed.push({ index: segments.length - 1, item, from: seconds, to: seconds + timeline.duration });
    seconds += timeline.duration;
    // The key moment again, slowed, right after the clip.
    if (item.replay && item.replay.to > item.replay.from) {
      const r = item.replay;
      const slowed = [{ id: "replay", t: r.from, length: r.to - r.from, rate: r.rate, ...(r.muted ? { muted: true } : {}) }];
      segments.push({
        kind: "clip",
        itemId: replayId(item.id),
        matchId: item.source.matchId,
        videoPath: game.videoPath,
        start: r.from,
        end: r.to,
        cropKeyframes: vertical ? clipKeyframes(item) : [],
        zooms: item.zooms ?? [],
        drawings: [],
        slows: slowed,
        overlay: null,
        texts: [],
        replayOf: item.id,
        volume: clipLevel(doc, item),
      });
      const long = segmentTimeline([], slowed, r.from, r.to, { ease: true }).duration;
      placed.push({ index: segments.length - 1, item, from: seconds, to: seconds + long });
      seconds += long;
    }
  }
  if (ctx.endCard && segments.some((s) => s.kind === "clip")) {
    segments.push({ kind: "end", line: ctx.endCard.line, seconds: ctx.endCard.seconds });
    seconds += ctx.endCard.seconds;
  }
  const total = r3(seconds);
  const m = doc.music;
  let music: PlannedMusic | null = null;
  if (m && total > 0) {
    const [at, until] = musicRange(m, total);
    const play = r3(until - at);
    music = { path: m.path, startSeconds: m.offset, playSeconds: play, delaySeconds: at, volume: m.volume, fadeInSeconds: Math.min(m.fadeIn, play), fadeOutSeconds: Math.min(m.fadeOut, play) };
    // The game's sound is lowered only where the song plays: under a clip whose middle it covers.
    if (m.duckGame) {
      for (const pc of placed) {
        const mid = (pc.from + pc.to) / 2;
        const seg = segments[pc.index];
        if (seg.kind === "clip" && (mid < at || mid > until)) segments[pc.index] = { ...seg, volume: clipLevel(doc, pc.item, false) };
      }
    }
  }
  return { format: doc.format, hardCuts: doc.transitions === "cut", music, segments, missing, seconds: total };
}

/** The id the end card has in the preview's sequence. */
export const END_CARD_ID = "end-card";

/** The plan as the preview plays it: the same clips, cards and end card, in the same order and length. */
export function planSequenceItems(plan: HighlightPlan): SequenceItem[] {
  return plan.segments.map((s): SequenceItem => {
    if (s.kind === "clip") return { kind: "clip", id: s.itemId, file: s.videoPath, in: s.start, out: s.end, slows: s.slows, drawings: s.drawings };
    return { kind: "card", id: s.kind === "card" ? s.itemId : END_CARD_ID, seconds: s.seconds };
  });
}
