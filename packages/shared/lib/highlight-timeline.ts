/**
 * The highlight editor's timeline, as numbers: how many pixels a second takes and how zooming keeps the moment
 * under the pointer still, the ruler's ticks, how far an edge may be dragged and what it snaps to, and a split.
 * Pure; the desktop draws it (apps/desktop/src/components/highlight/timeline.tsx).
 */
import { MIN_CLIP_SECONDS, type HighlightClipItem, type HighlightProjectDoc } from "./highlight-project";

/** The closest and the furthest zoom, pixels per second. */
export const MIN_PPS = 4;
export const MAX_PPS = 320;
/** Neither half of a split may be shorter than this, seconds. */
export const MIN_SPLIT_PART = 0.3;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
export const clampPps = (pps: number) => Math.min(MAX_PPS, Math.max(MIN_PPS, pps));

/** The zoom that shows the whole video in `width` pixels, with `pad` to spare. */
export function fitScale(duration: number, width: number, pad = 32): number {
  return clampPps((Math.max(1, width - pad)) / Math.max(1, duration));
}

/** A new zoom that keeps the second under `anchorX` (pixels from the view's left edge) where it is. */
export function zoomAround(view: { pps: number; scrollLeft: number }, nextPps: number, anchorX: number): { pps: number; scrollLeft: number } {
  const pps = clampPps(nextPps);
  const t = (view.scrollLeft + anchorX) / view.pps;
  return { pps, scrollLeft: Math.max(0, t * pps - anchorX) };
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
