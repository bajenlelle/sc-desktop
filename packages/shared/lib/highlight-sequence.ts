/**
 * A highlight as one run of time: its clips and cards laid end to end, so a
 * player can say where in which video file the picture is at any second of
 * the whole, and the other way round.
 *
 * A clip becomes spans through `segmentTimeline`, the same cut the export
 * makes (clip-timeline.ts): a stretch played at one rate, or a frame held
 * for a drawing. So the preview and the rendered file are the same length
 * and freeze and slow down at the same moments. Pure: the desktop's
 * sequence player (lib/sequence-player.ts) only drives the video with it.
 */
import { pieceOutAt, pieceOutput, segmentTimeline, type SlowSection, type TimelinePiece } from "./clip-timeline";

/** A stretch of one video file, with what slows or freezes it. Times are absolute source seconds. */
export interface SequenceClip {
  kind: "clip";
  id: string;
  /** The video file it plays from (a local path). */
  file: string;
  in: number;
  out: number;
  slows?: Pick<SlowSection, "t" | "length" | "rate" | "muted">[];
  drawings?: { id: string; t: number; hold: number }[];
}

/** A still card shown for a while. */
export interface SequenceCard {
  kind: "card";
  id: string;
  seconds: number;
}

export type SequenceItem = SequenceClip | SequenceCard;

interface SpanBase {
  itemId: string;
  /** Where the span sits in the whole, seconds. */
  seqStart: number;
  seqEnd: number;
}

/**
 * Source seconds [srcFrom, srcTo) of `file`, played at `rate`, the game's sound at `level` of the clip's own (1 when
 * left out; a slow section without sound goes to 0). An ease into or out of slow motion is EASE_STEPS spans.
 */
export interface PlaySpan extends SpanBase {
  kind: "play";
  file: string;
  srcFrom: number;
  srcTo: number;
  rate: number;
  level?: number;
}

/** How many steps of speed (and sound) a player takes through one ease: the export glides, a video element steps. */
export const EASE_STEPS = 4;

/** The frame at `srcAt` held still for a drawing. */
export interface HoldSpan extends SpanBase {
  kind: "hold";
  file: string;
  srcAt: number;
  drawingId: string;
}

export interface CardSpan extends SpanBase {
  kind: "card";
}

export type Span = PlaySpan | HoldSpan | CardSpan;

export interface Sequence {
  spans: Span[];
  duration: number;
  /** Each item's [start, end) in the whole. */
  itemRange: Map<string, [number, number]>;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Two source times this close are the same frame for every frame rate the export allows (60 at most). */
export const SEAM_TOLERANCE = 0.012;

/** The items end to end. An item with no length (a clip whose out isn't after its in, a card of no seconds) is left out. */
export function buildSequence(items: readonly SequenceItem[]): Sequence {
  const spans: Span[] = [];
  const itemRange = new Map<string, [number, number]>();
  let at = 0;
  const push = (span: Span) => {
    spans.push(span);
    at = span.seqEnd;
  };
  // An ease as steps, each at the rate of its slice of the curve, so the steps end exactly where the export's glide
  // does; a muted section's sound steps down over its ease in and back up over its ease out.
  const pushEase = (item: SequenceClip, p: TimelinePiece) => {
    const start = at;
    const L = p.to - p.from;
    const end = r3(start + r3(pieceOutput(p)));
    const easingIn = (p.speedTo ?? 1) < p.speed;
    for (let i = 0; i < EASE_STEPS; i++) {
      const u0 = (L * i) / EASE_STEPS;
      const u1 = (L * (i + 1)) / EASE_STEPS;
      const seqStart = at;
      const seqEnd = i === EASE_STEPS - 1 ? end : r3(start + pieceOutAt(p, u1));
      const level = p.muted ? (easingIn ? 1 - (i + 1) / EASE_STEPS : (i + 1) / EASE_STEPS) : undefined;
      push({
        kind: "play",
        itemId: item.id,
        file: item.file,
        seqStart,
        seqEnd,
        srcFrom: r3(item.in + p.from + u0),
        srcTo: i === EASE_STEPS - 1 ? r3(item.in + p.to) : r3(item.in + p.from + u1),
        rate: (u1 - u0) / Math.max(1e-6, pieceOutAt(p, u1) - pieceOutAt(p, u0)),
        ...(level !== undefined && level < 1 ? { level } : {}),
      });
    }
  };
  for (const item of items) {
    const itemStart = at;
    if (item.kind === "card") {
      if (!(item.seconds > 0)) continue;
      push({ kind: "card", itemId: item.id, seqStart: at, seqEnd: r3(at + item.seconds) });
    } else {
      if (!(item.out > item.in)) continue;
      const { pieces } = segmentTimeline(item.drawings ?? [], item.slows ?? [], item.in, item.out, { ease: true });
      if (pieces.length === 0) {
        push({ kind: "play", itemId: item.id, file: item.file, seqStart: at, seqEnd: r3(at + (item.out - item.in)), srcFrom: item.in, srcTo: item.out, rate: 1 });
      } else {
        for (const p of pieces) {
          const srcFrom = r3(item.in + p.from);
          const srcTo = r3(item.in + p.to);
          if (p.speedTo !== undefined) pushEase(item, p);
          else push({ kind: "play", itemId: item.id, file: item.file, seqStart: at, seqEnd: r3(at + (p.to - p.from) / p.speed), srcFrom, srcTo, rate: p.speed, ...(p.muted ? { level: 0 } : {}) });
          if (p.hold > 0 && p.drawingId) {
            push({ kind: "hold", itemId: item.id, file: item.file, seqStart: at, seqEnd: r3(at + p.hold), srcAt: srcTo, drawingId: p.drawingId });
          }
        }
      }
    }
    itemRange.set(item.id, [itemStart, at]);
  }
  return { spans, duration: at, itemRange };
}

/** The span at second `t` of the whole and the source second showing there (null on a card). Past either end, the nearest. */
export function locate(seq: Sequence, t: number): { index: number; span: Span; source: number | null } | null {
  if (seq.spans.length === 0) return null;
  const clamped = Math.min(Math.max(t, 0), seq.duration);
  let index = seq.spans.length - 1;
  for (let i = 0; i < seq.spans.length; i++) {
    if (clamped < seq.spans[i].seqEnd) {
      index = i;
      break;
    }
  }
  const span = seq.spans[index];
  return { index, span, source: sourceAt(span, clamped) };
}

/** The source second a span shows at second `t` of the whole. */
export function sourceAt(span: Span, t: number): number | null {
  if (span.kind === "card") return null;
  if (span.kind === "hold") return span.srcAt;
  const into = Math.min(Math.max(t - span.seqStart, 0), span.seqEnd - span.seqStart);
  return Math.min(span.srcTo, span.srcFrom + into * span.rate);
}

/** Where in the whole a clip shows source second `sourceT`: inside the clip's own range, the nearest end outside it. */
export function seqTimeOf(seq: Sequence, itemId: string, sourceT: number): number | null {
  const range = seq.itemRange.get(itemId);
  if (!range) return null;
  const plays = seq.spans.filter((s): s is PlaySpan => s.itemId === itemId && s.kind === "play");
  if (plays.length === 0) return range[0];
  if (sourceT <= plays[0].srcFrom) return range[0];
  for (const s of plays) {
    if (sourceT < s.srcTo) return r3(s.seqStart + (Math.max(sourceT, s.srcFrom) - s.srcFrom) / s.rate);
  }
  return range[1];
}

/**
 * Whether `next` goes straight on from `prev` in the same file: the two
 * halves of a split clip, or a slow section starting or ending inside a
 * clip. A player keeps playing through it (changing its rate if the spans
 * differ) instead of seeking.
 */
export function isSeamless(prev: Span | undefined, next: Span): boolean {
  return !!prev && prev.kind === "play" && next.kind === "play" && prev.file === next.file && Math.abs(next.srcFrom - prev.srcTo) <= SEAM_TOLERANCE;
}

/** The next span after `index` that plays video, with its place: what a player can get ready during a card. */
export function nextPlaySpan(seq: Sequence, index: number): { index: number; span: PlaySpan } | null {
  for (let i = index + 1; i < seq.spans.length; i++) {
    const s = seq.spans[i];
    if (s.kind === "play") return { index: i, span: s };
    if (s.kind === "hold") return null;
  }
  return null;
}
