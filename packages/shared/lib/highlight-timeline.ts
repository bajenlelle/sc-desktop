/**
 * The highlight editor's timeline, as numbers: how many pixels a second takes and how zooming keeps the moment
 * under the pointer still, the ruler's ticks, how far an edge may be dragged and what it snaps to, and a split.
 * Pure; the desktop draws it (apps/desktop/src/components/highlight/timeline.tsx).
 */
import { MIN_CLIP_SECONDS, type HighlightClipItem, type HighlightProjectDoc } from "./highlight-project";

/**
 * The furthest zoom when nothing else is known, and the closest, pixels per second. The editor's real floor is the
 * zoom that fits the whole video (fitScale), so zooming out stops where the video fills the view.
 */
export const MIN_PPS = 4;
export const MAX_PPS = 320;
/** Neither half of a split may be shorter than this, seconds. */
export const MIN_SPLIT_PART = 0.3;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
export const clampPps = (pps: number, minPps = MIN_PPS) => Math.min(MAX_PPS, Math.max(Math.min(minPps, MAX_PPS), pps));

/** The zoom that shows the whole video in `width` pixels, with `pad` to spare: however long the video is. */
export function fitScale(duration: number, width: number, pad = 32): number {
  return Math.min(MAX_PPS, Math.max(1, width - pad) / Math.max(1, duration));
}

/** What is on screen: the zoom and how far the view is scrolled, px. */
export interface ZoomView {
  pps: number;
  scrollLeft: number;
}

/** `pad`: px before second 0 on the track. `minPps`: the furthest zoom out (the fit). */
export interface ZoomBounds {
  pad?: number;
  minPps?: number;
}

/** The view that puts second `t` at `x` px from the view's left edge (never scrolled before the start). */
export function viewAt(t: number, x: number, pps: number, pad = 0): ZoomView {
  return { pps, scrollLeft: Math.max(0, pad + t * pps - x) };
}

/**
 * A pointer zoom (a pinch, ⌘-scroll): the second under `anchorX` (px from the view's left edge) stays exactly where
 * it is, so the place you're looking at holds still while everything spreads out from it.
 */
export function zoomAround(view: ZoomView, nextPps: number, anchorX: number, { pad = 0, minPps }: ZoomBounds = {}): ZoomView {
  const t = (view.scrollLeft + anchorX - pad) / view.pps;
  return viewAt(t, anchorX, clampPps(nextPps, minPps), pad);
}

/**
 * A key or button zoom, around the playhead at second `t` (2026-12-05, as Premiere's and Resolve's keys do): a
 * playhead in view keeps its place; one out of view comes to the middle, so the moment you're working on is
 * always what you zoom into.
 */
export function zoomAtTime(view: ZoomView, nextPps: number, t: number, { width, pad = 0, minPps }: ZoomBounds & { width: number }): ZoomView {
  const x = pad + t * view.pps - view.scrollLeft;
  const anchor = x >= 0 && x <= width ? x : width / 2;
  return viewAt(t, anchor, clampPps(nextPps, minPps), pad);
}

/**
 * The step `k` (0 to 1) of an animated zoom, a second moving from screen place `from.x` to `to.x`: the scale moves
 * evenly in proportion (×2 then ×2, not +10 then +10), so a zoom feels the same speed all the way.
 */
export function zoomBetween(from: { pps: number; x: number }, to: { pps: number; x: number }, k: number): { pps: number; x: number } {
  if (k <= 0) return from;
  if (k >= 1) return to;
  return { pps: from.pps * Math.pow(to.pps / from.pps, k), x: from.x + (to.x - from.x) * k };
}

const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];

/** Seconds between the ruler's labelled ticks: the shortest that leaves at least `minPx` between labels. */
export function rulerStep(pps: number, minPx = 64): number {
  return STEPS.find((s) => s * pps >= minPx) ?? STEPS[STEPS.length - 1];
}

/** The ruler's ticks up to `duration`: labelled ones every step, small ones at each fifth of it. */
export function rulerTicks(pps: number, duration: number): { t: number; major: boolean }[] {
  const step = rulerStep(pps);
  const minor = step / 5;
  const ticks: { t: number; major: boolean }[] = [];
  const count = Math.floor(duration / minor + 1e-6);
  for (let i = 0; i <= count; i++) ticks.push({ t: r3(i * minor), major: i % 5 === 0 });
  return ticks;
}

/** "0:05", "1:20". */
export function rulerLabel(t: number): string {
  const s = Math.round(t * 10) / 10;
  const whole = Math.floor(s);
  const tenth = Math.round((s - whole) * 10);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}${tenth ? `.${tenth}` : ""}`;
}

/**
 * Where a cut at `t` goes: halfway between two frames of a `fps` video, so neither part's first or last frame is
 * in doubt and the two parts together show every frame of the whole once.
 */
export function snapBetweenFrames(t: number, fps = 25): number {
  return r3((Math.round(t * fps) - 0.5) / fps);
}

/** How far a clip's edge may go: the start not before the video's, the end not past it, a second apart at least. */
export function trimLimits(clip: Pick<HighlightClipItem, "in" | "out">, edge: "in" | "out", sourceDuration?: number): { min: number; max: number } {
  return edge === "in"
    ? { min: 0, max: r3(clip.out - MIN_CLIP_SECONDS) }
    : { min: r3(clip.in + MIN_CLIP_SECONDS), max: sourceDuration ?? Number.POSITIVE_INFINITY };
}

/** How a block on the timeline is being dragged: all of it, or one of its ends. */
export type BlockMode = "move" | "start" | "end";

/**
 * A block attached to the track (a replay's stretch, a zoom, the song) dragged by `delta`: moved whole (its length
 * kept, stopped at the bounds), or one end trimmed (stopped at the bound and at `minLength` from the other end).
 */
export function dragBlock(
  range: readonly [number, number],
  mode: BlockMode,
  delta: number,
  bounds: { min: number; max: number; minLength: number },
): [number, number] {
  const [a, b] = range;
  const len = b - a;
  if (mode === "move") {
    const from = Math.min(bounds.max - len, Math.max(bounds.min, a + delta));
    return [r3(from), r3(from + len)];
  }
  if (mode === "start") return [r3(Math.min(b - bounds.minLength, Math.max(bounds.min, a + delta))), b];
  return [a, r3(Math.max(a + bounds.minLength, Math.min(bounds.max, b + delta)))];
}

/** A block's drag snapped: the moving end onto a target, or, moving it whole, whichever end is nearer one. */
export function snapBlock(
  range: readonly [number, number],
  mode: BlockMode,
  targets: readonly number[],
  within: number,
): { range: [number, number]; at: number | null } {
  const [a, b] = range;
  if (mode === "start") {
    const s = snapTo(a, targets, within);
    return { range: [s, b], at: s !== a ? s : null };
  }
  if (mode === "end") {
    const s = snapTo(b, targets, within);
    return { range: [a, s], at: s !== b ? s : null };
  }
  const sa = snapTo(a, targets, within);
  const sb = snapTo(b, targets, within);
  const da = Math.abs(sa - a);
  const db = Math.abs(sb - b);
  if (sa !== a && (sb === b || da <= db)) return { range: [sa, r3(sa + b - a)], at: sa };
  if (sb !== b) return { range: [r3(sb - (b - a)), sb], at: sb };
  return { range: [a, b], at: null };
}

/** `t` moved onto the nearest of `targets` within `within` seconds, else as it is. */
export function snapTo(t: number, targets: readonly number[], within: number): number {
  let best = t;
  let gap = within;
  for (const x of targets) {
    const d = Math.abs(x - t);
    if (d <= gap) {
      best = x;
      gap = d;
    }
  }
  return best;
}

/**
 * The clip cut in two at source second `at` (snapped between frames): the first part keeps the clip's id, the
 * second takes `newId`. Everything on the clip is in source seconds, so each part keeps what falls inside it.
 * The same document when `at` leaves a part too short.
 */
export function splitClip(doc: HighlightProjectDoc, id: string, at: number, newId: string, fps = 25): HighlightProjectDoc {
  const index = doc.items.findIndex((i) => i.id === id);
  const clip = doc.items[index];
  if (!clip || clip.kind !== "clip") return doc;
  const cut = snapBetweenFrames(at, fps);
  if (cut - clip.in < MIN_SPLIT_PART || clip.out - cut < MIN_SPLIT_PART) return doc;
  const first: HighlightClipItem = { ...clip, out: cut, trimmed: true };
  const second: HighlightClipItem = { ...clip, id: newId, in: cut, trimmed: true };
  const items = [...doc.items];
  items.splice(index, 1, first, second);
  return { ...doc, items };
}

/** One effect on a clip's Effects lane: where it is, in the clip's source seconds. */
export interface LaneSpan {
  id: string;
  from: number;
  to: number;
}

/**
 * Which row of a clip's Effects lane each effect goes on: the first row it doesn't overlap anything already on,
 * so effects that share a moment (a zoom during slow motion) stack and the rest stay on one row.
 */
export function laneRows(spans: readonly LaneSpan[], maxRows = 3): Map<string, number> {
  const rows: LaneSpan[][] = [];
  const out = new Map<string, number>();
  for (const s of [...spans].sort((a, b) => a.from - b.from || a.to - b.to)) {
    let r = rows.findIndex((row) => row.every((x) => s.from >= x.to - 1e-6 || s.to <= x.from + 1e-6));
    if (r < 0) r = rows.length < maxRows ? rows.length : maxRows - 1;
    (rows[r] ??= []).push(s);
    out.set(s.id, r);
  }
  return out;
}

/** A clip's effects as lane spans: slow motion, frames held (a moment, given a little room), zooms. */
export function clipLaneSpans(clip: Pick<HighlightClipItem, "slows" | "drawings" | "zooms">): LaneSpan[] {
  return [
    ...(clip.slows ?? []).map((s) => ({ id: s.id, from: s.t, to: s.t + s.length })),
    ...(clip.drawings ?? []).map((d) => ({ id: d.id, from: d.t - 0.05, to: d.t + 0.05 })),
    ...(clip.zooms ?? []).map((z) => ({ id: z.id, from: z.from, to: z.to })),
  ];
}
