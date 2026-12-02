/**
 * Crop-path math for vertical (9:16) export — the single source of truth
 * for both the editor's live preview and the ffmpeg export, so what the
 * user scrubs is exactly what renders.
 *
 * Model: a clip's pan is a sparse list of keyframes { t, cx } where t is
 * ABSOLUTE source-video seconds (robust to pre/post-roll edits) and cx is
 * the crop-window CENTER normalized to 0..1 of source width (resolution
 * independent). Outside the keyframed range the window holds the nearest
 * value — the sparse-keyframes-plus-interpolation architecture every
 * reframing tool (Premiere Auto Reframe, DaVinci, CapCut, AutoFlip)
 * converges on.
 *
 * Between keyframes the window moves on a monotone cubic (Fritsch–Carlson):
 * it passes through every keyframe, flows through the middle ones without
 * stopping, never swings past a keyframe's value (so never out of the
 * frame), and starts and ends at rest — a two-keyframe pan eases in and
 * out (2026-12-02, easy framing). The export's crop expression is linear,
 * so `toSegmentKeyframes` hands it this curve as dense, thinned points.
 *
 * Also here: the edits the framing editor makes (place, move, remove a
 * keyframe) and a recorded pass merged in like a DAW's Touch automation.
 */

export interface CropKeyframe {
  /** Absolute source-video time, seconds. */
  t: number;
  /** Crop-window center, normalized 0..1 of source width. */
  cx: number;
}

/** Center fallback when a clip has no keyframes: static middle crop. */
export const DEFAULT_CX = 0.5;

/** 9:16 window width as a fraction of a 16:9 source's width: (h*9/16)/w. */
export function cropWidthFrac(sourceW: number, sourceH: number): number {
  return Math.min(1, (sourceH * 9) / 16 / sourceW);
}

function sorted(keyframes: CropKeyframe[]): CropKeyframe[] {
  return [...keyframes].sort((a, b) => a.t - b.t);
}

/** Keyframes sorted by time, with keyframes less than 1 ms apart collapsed (the later wins). */
function clean(keyframes: CropKeyframe[]): CropKeyframe[] {
  const out: CropKeyframe[] = [];
  for (const k of sorted(keyframes)) {
    const prev = out[out.length - 1];
    if (prev && k.t - prev.t < 0.001) out[out.length - 1] = k;
    else out.push(k);
  }
  return out;
}

/** Fritsch–Carlson tangents: zero at the ends and where the path turns, so the curve never overshoots. */
function tangents(k: CropKeyframe[]): number[] {
  const n = k.length;
  const m = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const h0 = k[i].t - k[i - 1].t;
    const h1 = k[i + 1].t - k[i].t;
    const d0 = (k[i].cx - k[i - 1].cx) / h0;
    const d1 = (k[i + 1].cx - k[i].cx) / h1;
    if (d0 * d1 <= 0) continue;
    m[i] = (3 * (h0 + h1)) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1);
  }
  return m;
}

/** A path ready to be read many times (a preview reads it every frame). */
export interface CropPath {
  at: (t: number) => number;
}

export function cropPath(keyframes: CropKeyframe[] | undefined): CropPath {
  if (!keyframes || keyframes.length === 0) return { at: () => DEFAULT_CX };
  const k = clean(keyframes);
  if (k.length === 1) return { at: () => k[0].cx };
  const m = tangents(k);
  return {
    at: (t) => {
      if (t <= k[0].t) return k[0].cx;
      const last = k[k.length - 1];
      if (t >= last.t) return last.cx;
      let i = 1;
      while (t > k[i].t) i++;
      const a = k[i - 1];
      const b = k[i];
      const h = b.t - a.t;
      const u = (t - a.t) / h;
      const u2 = u * u;
      const u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * a.cx + (u3 - 2 * u2 + u) * h * m[i - 1] + (-2 * u3 + 3 * u2) * b.cx + (u3 - u2) * h * m[i];
    },
  };
}

/**
 * Window center at time t, on the smooth path through the keyframes, held at
 * the first/last value outside them. Empty/missing keyframes → DEFAULT_CX.
 */
export function cxAt(keyframes: CropKeyframe[] | undefined, t: number): number {
  return cropPath(keyframes).at(t);
}

/** The old straight-line path between keyframes (what the export's crop expression draws between its points). */
export function linearCxAt(keyframes: CropKeyframe[] | undefined, t: number): number {
  if (!keyframes || keyframes.length === 0) return DEFAULT_CX;
  const kfs = sorted(keyframes);
  if (t <= kfs[0].t) return kfs[0].cx;
  const last = kfs[kfs.length - 1];
  if (t >= last.t) return last.cx;
  for (let i = 1; i < kfs.length; i++) {
    if (t <= kfs[i].t) {
      const a = kfs[i - 1];
      const b = kfs[i];
      const span = b.t - a.t;
      if (span <= 0) return b.cx;
      return a.cx + ((b.cx - a.cx) * (t - a.t)) / span;
    }
  }
  return last.cx;
}

/** Keep the window inside the frame: center is limited by half its width. */
export function clampCx(cx: number, cropWFrac: number): number {
  const half = cropWFrac / 2;
  if (half >= 0.5) return 0.5;
  return Math.min(1 - half, Math.max(half, cx));
}

/**
 * How far to move the whole frame sideways so the 9:16 window fills a
 * viewport: the frame is `frameW` px wide, the viewport `viewportW`, and the
 * window's centre (clamped inside the frame, as the export clamps it) lands
 * on the viewport's centre. The same picture the export's crop cuts out.
 */
export function cropTranslateX(cx: number, cropWFrac: number, frameW: number, viewportW: number): number {
  return viewportW / 2 - clampCx(cx, cropWFrac) * frameW;
}

/**
 * Convert absolute-time keyframes to a segment-relative list for export:
 * t' = t - clipStart, keyframes outside [clipStart, clipEnd] collapse onto
 * the boundary (preserving the interpolated value there), sorted, deduped
 * (last write wins within 1 ms), always non-empty. ffmpeg's crop filter
 * sees t starting at 0 from the seek point, so segment-relative is the
 * wire format.
 */
export function toSegmentKeyframes(
  keyframes: CropKeyframe[] | undefined,
  clipStart: number,
  clipEnd: number,
): CropKeyframe[] {
  if (!keyframes || keyframes.length === 0) return [{ t: 0, cx: DEFAULT_CX }];
  // The smooth path as points the export draws straight lines between.
  const result = bakePath(keyframes, clipStart, clipEnd).map((k) => ({ t: k.t - clipStart, cx: k.cx }));
  const deduped: CropKeyframe[] = [];
  for (const k of result) {
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(prev.t - k.t) < 0.001) {
      deduped[deduped.length - 1] = k;
    } else {
      deduped.push(k);
    }
  }
  return deduped;
}

/**
 * A pan path moved with its clip: keyframe times are absolute video seconds,
 * so when a sync change moves a clip's cut by `deltaSeconds`, its pan has to
 * move the same way to keep following the same frames.
 */
export function shiftKeyframes(kfs: CropKeyframe[], deltaSeconds: number): CropKeyframe[] {
  return kfs.map((k) => ({ ...k, t: Math.round((k.t + deltaSeconds) * 1000) / 1000 }));
}

// ── the smooth path as points ──

/** How often the smooth path is sampled for the export, seconds. */
export const BAKE_STEP = 0.1;
/** How far the export's straight lines may stray from the smooth path, of the frame's width. */
export const BAKE_TOLERANCE = 0.002;
/**
 * The most points the export gets for one clip: its crop expression nests one if() per point, and ffmpeg's
 * expression parser gives up past about 100 levels (measured 2026-12-02: 80 fine, 100 refused).
 */
export const BAKE_MAX_POINTS = 64;

/** Ramer–Douglas–Peucker: the fewest points whose straight lines stay within `tolerance` of these. */
export function thinPoints(points: CropKeyframe[], tolerance: number): CropKeyframe[] {
  if (points.length <= 2) return points.slice();
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let far = tolerance;
    for (let i = a + 1; i < b; i++) {
      const p = points[i];
      const u = (p.t - points[a].t) / (points[b].t - points[a].t || 1);
      const off = Math.abs(p.cx - (points[a].cx + (points[b].cx - points[a].cx) * u));
      if (off > far) {
        far = off;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = true;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const r4 = (v: number) => Math.round(v * 10000) / 10000;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * The smooth path between two absolute seconds as points (absolute seconds), sampled every BAKE_STEP and at every
 * keyframe inside, thinned so straight lines between them stay within BAKE_TOLERANCE of the curve.
 */
export function bakePath(keyframes: CropKeyframe[] | undefined, start: number, end: number): CropKeyframe[] {
  const path = cropPath(keyframes);
  if (!(end > start)) return [{ t: r3(start), cx: r4(path.at(start)) }];
  const times = new Set<number>([start, end]);
  for (let t = start + BAKE_STEP; t < end; t += BAKE_STEP) times.add(r3(t));
  for (const k of keyframes ?? []) if (k.t > start && k.t < end) times.add(k.t);
  const points = [...times].sort((a, b) => a - b).map((t) => ({ t: r3(t), cx: r4(path.at(t)) }));
  // A long, busy path is drawn a little looser rather than not at all.
  let tolerance = BAKE_TOLERANCE;
  let thinned = thinPoints(points, tolerance);
  while (thinned.length > BAKE_MAX_POINTS) {
    tolerance *= 1.5;
    thinned = thinPoints(points, tolerance);
  }
  return thinned;
}

// ── edits ──

/** A placement this close to a clip's start or end lands on it, seconds. */
export const EDGE_SNAP = 0.3;
/** A placement this close to a keyframe changes that keyframe, seconds. */
export const KEYFRAME_MERGE = 0.25;

/** The window put at `cx` at second `t`: snapped onto the clip's edges, replacing a keyframe right there. */
export function placeAt(
  keyframes: CropKeyframe[] | undefined,
  t: number,
  cx: number,
  clip?: { start: number; end: number },
): { keyframes: CropKeyframe[]; t: number } {
  let at = t;
  if (clip) {
    if (Math.abs(at - clip.start) <= EDGE_SNAP) at = clip.start;
    else if (Math.abs(at - clip.end) <= EDGE_SNAP) at = clip.end;
  }
  at = r3(at);
  const kfs = (keyframes ?? []).filter((k) => Math.abs(k.t - at) > KEYFRAME_MERGE);
  kfs.push({ t: at, cx: r4(cx) });
  return { keyframes: sorted(kfs), t: at };
}

/** The keyframe at second `from` moved to second `to` (kept inside `clip`, never onto another keyframe). */
export function moveKeyframe(keyframes: CropKeyframe[], from: number, to: number, clip?: { start: number; end: number }): CropKeyframe[] {
  const i = keyframes.findIndex((k) => Math.abs(k.t - from) < 0.0005);
  if (i < 0) return keyframes;
  let at = clip ? Math.min(clip.end, Math.max(clip.start, to)) : to;
  at = r3(at);
  const others = keyframes.filter((_, j) => j !== i);
  if (others.some((k) => Math.abs(k.t - at) < 0.04)) return keyframes;
  return sorted([...others, { ...keyframes[i], t: at }]);
}

/** The keyframe at second `t` taken out. */
export function removeKeyframe(keyframes: CropKeyframe[], t: number): CropKeyframe[] {
  return keyframes.filter((k) => Math.abs(k.t - t) >= 0.0005);
}

/** The keyframe nearest second `t` within `within` seconds, or null. */
export function nearestKeyframe(keyframes: CropKeyframe[] | undefined, t: number, within = Infinity): CropKeyframe | null {
  let best: CropKeyframe | null = null;
  for (const k of keyframes ?? []) if (Math.abs(k.t - t) <= within && (!best || Math.abs(k.t - t) < Math.abs(best.t - t))) best = k;
  return best;
}

/** The keyframe before or after second `t` (more than a frame away), or null. */
export function stepKeyframe(keyframes: CropKeyframe[] | undefined, t: number, dir: -1 | 1): CropKeyframe | null {
  const kfs = sorted(keyframes ?? []);
  if (dir > 0) return kfs.find((k) => k.t > t + 0.02) ?? null;
  return [...kfs].reverse().find((k) => k.t < t - 0.02) ?? null;
}

// ── a pass recorded by hand ──

/** A sample of the window while recording: where it was at second `t`, and whether the button was held (writing). */
export interface RecordSample {
  t: number;
  cx: number;
  held: boolean;
}

/** How far a recorded pass may stray from the hand's samples, of the frame's width. */
export const RECORD_TOLERANCE = 0.012;
/** The closest two points of a recorded pass may be, seconds: fewer points to see and to edit. */
export const RECORD_MIN_GAP = 0.12;
/** After a recorded stretch is let go, old points this close after it go too: the window rests where it was dropped. */
export const LATCH_HOLD = 0.4;

/** Points no closer than `gap` seconds apart (the first and last always kept). */
function spaced(points: CropKeyframe[], gap: number): CropKeyframe[] {
  if (points.length <= 2) return points;
  const out: CropKeyframe[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) if (points[i].t - out[out.length - 1].t >= gap) out.push(points[i]);
  const last = points[points.length - 1];
  if (last.t - out[out.length - 1].t < gap && out.length > 1) out.pop();
  out.push(last);
  return out;
}

/** One Euro filter (Casiez et al.): steady when the hand is slow, quick when it moves fast. */
export function smoothSamples(samples: { t: number; cx: number }[], minCutoff = 1.2, beta = 0.6): { t: number; cx: number }[] {
  const alpha = (cutoff: number, dt: number) => {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  };
  const out: { t: number; cx: number }[] = [];
  let x = 0;
  let dx = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (i === 0) {
      x = s.cx;
      out.push({ t: s.t, cx: x });
      continue;
    }
    const dt = Math.max(1e-3, s.t - samples[i - 1].t);
    const rawDx = (s.cx - x) / dt;
    dx += alpha(1, dt) * (rawDx - dx);
    const cutoff = minCutoff + beta * Math.abs(dx);
    x += alpha(cutoff, dt) * (s.cx - x);
    out.push({ t: s.t, cx: x });
  }
  return out;
}

/**
 * A recorded pass merged into the path like a DAW's Touch automation: only the stretches where the button was held
 * write; there the keyframes are replaced by the hand's path (smoothed, thinned), and everywhere else the path is as
 * it was. Each written stretch joins the old path at its ends. Times are absolute source seconds; samples are in
 * playback order (a pass may run at a slowed speed: only `t` matters).
 */
export function recordPass(keyframes: CropKeyframe[] | undefined, samples: RecordSample[], clip?: { start: number; end: number }): CropKeyframe[] {
  const inClip = (t: number) => !clip || (t >= clip.start - 0.001 && t <= clip.end + 0.001);
  const ordered = samples.filter((s) => inClip(s.t)).sort((a, b) => a.t - b.t);
  // The held stretches.
  const stretches: { t: number; cx: number }[][] = [];
  let run: { t: number; cx: number }[] = [];
  for (const s of ordered) {
    if (s.held) run.push({ t: s.t, cx: s.cx });
    else if (run.length) {
      stretches.push(run);
      run = [];
    }
  }
  if (run.length) stretches.push(run);
  let kfs = clean(keyframes ?? []);
  for (const st of stretches) {
    if (st.length === 0) continue;
    const from = st[0].t;
    const to = st[st.length - 1].t;
    const path = spaced(
      thinPoints(
        smoothSamples(st).map((p) => ({ t: r3(p.t), cx: r4(p.cx) })),
        RECORD_TOLERANCE,
      ),
      RECORD_MIN_GAP,
    );
    // The old path where the hand took hold, so the curve leaves it smoothly. Where it's let go the window stays (a
    // latch): the pass's last point holds until the next point set before, which it then eases to.
    const before = kfs.length ? { t: r3(from - 0.15), cx: r4(cxAt(kfs, from - 0.15)) } : null;
    // The drop is where the hand was, not the smoothed curve's lagging end.
    const drop = { t: r3(to), cx: r4(st[st.length - 1].cx) };
    const body = st.length > 1 ? path.filter((p) => p.t < to - RECORD_MIN_GAP / 2) : [];
    const kept = kfs.filter((k) => k.t < from - 0.15 - 0.001 || k.t > to + LATCH_HOLD + 0.001);
    const joins = [before].filter((k): k is CropKeyframe => !!k && inClip(k.t) && (!clip || (k.t > clip.start && k.t < clip.end)));
    kfs = clean([...kept, ...joins, ...body, drop]);
  }
  return kfs;
}
