/**
 * Zooming in on the player for a moment (the highlight editor, 2026-12-02): a stretch of a clip where the picture
 * is enlarged around a point, easing in and out. The same numbers drive the preview (a transform on the stage) and
 * the export (apps/desktop/src-tauri/src/lib.rs, `build_zoom_filter`: the frame scaled every frame, then cut back
 * to its size around the point).
 *
 * A zoom's times are source seconds of its clip, like everything on a clip; its point is a fraction of the visible
 * picture (the 9:16 window, or the 16:9 frame). Zoomed, the point is brought to the middle as far as the picture
 * allows: the visible part's left edge is `clip(x·z − ½, 0, z − 1)` of the picture's width (likewise for the top).
 */

export interface ZoomSection {
  id: string;
  /** Source seconds of its clip. */
  from: number;
  to: number;
  /** How much larger: 1.25, 1.5 or 2. */
  scale: number;
  /** The point zoomed in on, 0–1 of the visible picture's width and height. */
  x: number;
  y: number;
}

export const ZOOM_SCALES = [1.25, 1.5, 2] as const;
export const DEFAULT_ZOOM_SCALE = 1.5;
/** How long a zoom takes to go in and to come out, seconds (less in a short zoom: half of it each way). */
export const ZOOM_EASE = 0.35;
/** The shortest zoom, seconds. */
export const MIN_ZOOM_SECONDS = 0.5;
/** How long a new zoom is, seconds. */
export const NEW_ZOOM_SECONDS = 1.5;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Smoothstep: 0 → 1 with no speed at either end. */
export const ease = (u: number) => {
  const c = clamp(u, 0, 1);
  return c * c * (3 - 2 * c);
};

/** How far into a zoom's in-and-out it is at `t`: 0 outside it, 1 once fully in. */
export function zoomAmount(z: Pick<ZoomSection, "from" | "to">, t: number): number {
  if (t < z.from || t > z.to) return 0;
  const d = Math.min(ZOOM_EASE, (z.to - z.from) / 2);
  if (d <= 0) return 1;
  return Math.min(ease((t - z.from) / d), ease((z.to - t) / d));
}

/** The zoom at source second `t`: how much larger, and around which point. 1× around the middle outside any zoom. */
export function zoomAt(zooms: readonly ZoomSection[] | undefined, t: number): { z: number; x: number; y: number } {
  for (const zs of zooms ?? []) {
    const k = zoomAmount(zs, t);
    if (k > 0) return { z: 1 + (zs.scale - 1) * k, x: zs.x, y: zs.y };
  }
  return { z: 1, x: 0.5, y: 0.5 };
}

/** The visible part's top-left corner zoomed `z` times around (x, y), as a fraction of the picture's size. */
export function zoomOffset(z: number, x: number, y: number): { ox: number; oy: number } {
  return { ox: clamp(x * z - 0.5, 0, z - 1), oy: clamp(y * z - 0.5, 0, z - 1) };
}

/** A new zoom at `t` in a clip `[start, end]`: as long as a new one is, inside the clip, not over the others. */
export function newZoom(zooms: readonly ZoomSection[] | undefined, t: number, clip: { start: number; end: number }, id: string): ZoomSection | null {
  const room = freeRoom(zooms ?? [], t, clip, null);
  if (!room || room[1] - room[0] < MIN_ZOOM_SECONDS) return null;
  const len = Math.min(NEW_ZOOM_SECONDS, room[1] - room[0]);
  const from = clamp(t - 0.2, room[0], room[1] - len);
  return { id, from: r3(from), to: r3(from + len), scale: DEFAULT_ZOOM_SCALE, x: 0.5, y: 0.5 };
}

/** The stretch around `t` free of other zooms (`except` left out), inside the clip; null when `t` is in one. */
export function freeRoom(zooms: readonly ZoomSection[], t: number, clip: { start: number; end: number }, except: string | null): [number, number] | null {
  let lo = clip.start;
  let hi = clip.end;
  for (const z of zooms) {
    if (z.id === except) continue;
    if (t >= z.from && t <= z.to) return null;
    if (z.to <= t) lo = Math.max(lo, z.to);
    if (z.from >= t) hi = Math.min(hi, z.from);
  }
  return [lo, hi];
}

/** A zoom changed and kept in its place: inside the clip, not over its neighbours, its point in the picture. */
export function fitZoom(zooms: readonly ZoomSection[], next: ZoomSection, clip: { start: number; end: number }): ZoomSection {
  const mid = (next.from + next.to) / 2;
  const room = freeRoom(zooms, clamp(mid, clip.start, clip.end), clip, next.id) ?? [clip.start, clip.end];
  const len = Math.max(MIN_ZOOM_SECONDS, Math.min(next.to - next.from, room[1] - room[0]));
  const from = clamp(next.from, room[0], room[1] - len);
  const to = Math.min(room[1], Math.max(from + MIN_ZOOM_SECONDS, next.to));
  return { ...next, from: r3(from), to: r3(to), scale: clamp(next.scale, 1, 3), x: r3(clamp(next.x, 0, 1)), y: r3(clamp(next.y, 0, 1)) };
}

/**
 * The zooms of a segment that plays source seconds `[start, end]`, in seconds from its start, cut to it: what the
 * export is sent (a clip, or its replay).
 */
export function segmentZooms(zooms: readonly ZoomSection[] | undefined, start: number, end: number): Omit<ZoomSection, "id">[] {
  return (zooms ?? [])
    .filter((z) => z.to > start && z.from < end)
    .map((z) => ({ from: r3(z.from - start), to: r3(z.to - start), scale: z.scale, x: z.x, y: z.y }));
}
