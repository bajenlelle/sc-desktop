/**
 * The framing editor's state, shared by the overlay on the picture (framing-overlay.tsx) and the bar under it
 * (framing-bar.tsx): where the 9:16 window is over a clip, and the ways to change it (2026-12-02, easy framing).
 *
 * - Click the picture where the player is: the window goes there at the playhead (snapped onto the clip's start or
 *   end when the playhead is near them). With one point the window stays there for the whole clip.
 * - Points are objects: select one (the playhead goes there), move it in time, remove it, step between them.
 * - Record: playback at a slowed speed from a second before the playhead; while the button is held the window
 *   follows the pointer, and on release it goes back to the path that was there (a DAW's Touch automation). The pass
 *   is merged into the path when it stops (crop-path.ts `recordPass`).
 *
 * Every change goes to `onChange` as one step with a label. A page with its own undo passes `undo`/`redo`; otherwise
 * the editor keeps a history of its own for the session.
 *
 * Keys while it's open (its own key scope, on top of the page's): Space plays, ←/→ step a frame (⇧ a second),
 * `,`/`.` step between points, Home/End go to the clip's start/end, R records, Delete removes the selected point,
 * ⌘Z/⇧⌘Z undo and redo, Esc stops a recording (dropping it) or leaves.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  clampCx,
  cropPath,
  moveKeyframe,
  placeAt,
  recordPass,
  removeKeyframe,
  stepKeyframe,
  type CropKeyframe,
  type RecordSample,
} from "@scoutable/shared/lib/crop-path";
import { useHotkeys, useKeyScope, useSpaceToPlay } from "@/lib/key-scope";

/** The time the editor works in: source-video seconds of the clip, and the transport. */
export interface FramingClock {
  /** The element showing the frame (its shape decides the window's width). */
  video: () => HTMLVideoElement | null;
  time: () => number;
  seek: (t: number) => void;
  play: () => void;
  pause: () => void;
  playing: () => boolean;
  /** Playback speed while recording; 1 puts it back. */
  setRate: (rate: number) => void;
}

export type RecordRate = 0.25 | 0.5 | 1;

export interface LivePass {
  keyframes: CropKeyframe[];
  stretches: [number, number][];
  /** Bumped on every change, so a reader knows when to draw again. */
  version: number;
}
const FRAME = 1 / 25;
/** Recording starts this long before the playhead, so the hand is moving when it matters. */
const PRE_ROLL = 1;
let rememberedRate: RecordRate = 0.5;

export interface FramingEditor {
  keyframes: CropKeyframe[];
  clip: { start: number; end: number };
  clock: FramingClock;
  path: ReturnType<typeof cropPath>;
  selected: number | null;
  select: (t: number | null) => void;
  /** The window put at `cx` at the playhead (pausing first): one step. */
  place: (cx: number, label?: string) => void;
  /** A value to show instead of the path while something moves (a drag, a glide); null = the path. */
  live: React.MutableRefObject<number | null>;
  move: (from: number, to: number) => void;
  remove: (t: number) => void;
  step: (dir: -1 | 1) => void;
  goEdge: (edge: "start" | "end") => void;
  reset: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  recording: boolean;
  rate: RecordRate;
  setRate: (r: RecordRate) => void;
  toggleRecord: () => void;
  cancelRecord: () => void;
  /** The pointer while recording: held (writing) and where (0..1 of the frame's width). */
  pointer: React.MutableRefObject<{ held: boolean; cx: number }>;
  /**
   * The pass so far, while recording: the path as it would be if it stopped now, and the stretches being written.
   * Read every display frame by the lane (no page renders); null when not recording.
   */
  livePass: React.MutableRefObject<LivePass | null>;
  /** The window's width as a fraction of the frame's (from the video's shape). */
  windowFrac: () => number;
  /** Clamp a centre so the window stays inside the frame. */
  clamp: (cx: number) => number;
}

export function useFramingEditor({
  keyframes,
  clip,
  clock,
  onChange,
  undo: pageUndo,
  redo: pageRedo,
  onExit,
  active = true,
}: {
  keyframes: CropKeyframe[] | undefined;
  clip: { start: number; end: number };
  clock: FramingClock;
  /** The new path (null: none, the middle) as one step with a label. */
  onChange: (keyframes: CropKeyframe[] | null, label: string) => void;
  /** The page's own undo/redo (each returns whether it did something); else the editor keeps its own. */
  undo?: () => boolean;
  redo?: () => boolean;
  /** Esc when nothing is recording. */
  onExit?: () => void;
  active?: boolean;
}): FramingEditor {
  const kfs = useMemo(() => keyframes ?? [], [keyframes]);
  const path = useMemo(() => cropPath(kfs), [kfs]);
  const [selected, setSelected] = useState<number | null>(null);
  const live = useRef<number | null>(null);
  const pointer = useRef({ held: false, cx: 0.5 });
  const kfsRef = useRef(kfs);
  kfsRef.current = kfs;
  const clipRef = useRef(clip);
  clipRef.current = clip;

  // A selected point that's gone (undone, moved by a sync change) is let go.
  useEffect(() => {
    if (selected !== null && !kfs.some((k) => Math.abs(k.t - selected) < 0.0005)) setSelected(null);
  }, [kfs, selected]);

  // The session's own history, when the page has none.
  const [past, setPast] = useState<(CropKeyframe[] | null)[]>([]);
  const [future, setFuture] = useState<(CropKeyframe[] | null)[]>([]);
  const commit = useCallback(
    (next: CropKeyframe[] | null, label: string) => {
      if (!pageUndo) {
        setPast((p) => [...p.slice(-99), kfsRef.current.length ? kfsRef.current : null]);
        setFuture([]);
      }
      onChange(next && next.length ? next : null, label);
    },
    [onChange, pageUndo],
  );
  const undo = useCallback(() => {
    if (pageUndo) {
      pageUndo();
      return;
    }
    setPast((p) => {
      if (!p.length) return p;
      const prev = p[p.length - 1];
      setFuture((f) => [kfsRef.current.length ? kfsRef.current : null, ...f]);
      onChange(prev, "Undo");
      return p.slice(0, -1);
    });
  }, [pageUndo, onChange]);
  const redo = useCallback(() => {
    if (pageRedo) {
      pageRedo();
      return;
    }
    setFuture((f) => {
      if (!f.length) return f;
      const next = f[0];
      setPast((p) => [...p, kfsRef.current.length ? kfsRef.current : null]);
      onChange(next, "Redo");
      return f.slice(1);
    });
  }, [pageRedo, onChange]);

  const windowFrac = useCallback(() => {
    const v = clock.video();
    return v && v.videoWidth > 0 && v.videoHeight > 0 ? Math.min(1, (v.videoHeight * 9) / 16 / v.videoWidth) : 0.31640625;
  }, [clock]);
  const clamp = useCallback((cx: number) => clampCx(cx, windowFrac()), [windowFrac]);

  const place = useCallback(
    (cx: number, label = "Move the window") => {
      if (clock.playing()) clock.pause();
      const { keyframes: next, t } = placeAt(kfsRef.current, clock.time(), clamp(cx), clipRef.current);
      commit(next, label);
      setSelected(t);
      if (Math.abs(clock.time() - t) > 0.001) clock.seek(t);
    },
    [clock, clamp, commit],
  );

  const select = useCallback(
    (t: number | null) => {
      setSelected(t);
      if (t !== null) {
        clock.pause();
        clock.seek(t);
      }
    },
    [clock],
  );
  const move = useCallback(
    (from: number, to: number) => {
      const next = moveKeyframe(kfsRef.current, from, to, clipRef.current);
      if (next === kfsRef.current) return;
      commit(next, "Move the point");
      const moved = next.find((k) => !kfsRef.current.some((o) => Math.abs(o.t - k.t) < 0.0005));
      if (moved) {
        setSelected(moved.t);
        clock.seek(moved.t);
      }
    },
    [commit, clock],
  );
  const remove = useCallback(
    (t: number) => {
      commit(removeKeyframe(kfsRef.current, t), "Remove the point");
      setSelected(null);
    },
    [commit],
  );
  const step = useCallback(
    (dir: -1 | 1) => {
      const k = stepKeyframe(kfsRef.current, clock.time(), dir);
      if (k) select(k.t);
    },
    [clock, select],
  );
  const goEdge = useCallback(
    (edge: "start" | "end") => {
      clock.pause();
      setSelected(null);
      const { start, end } = clipRef.current;
      clock.seek(edge === "start" ? start : Math.max(start, end - FRAME));
    },
    [clock],
  );
  const reset = useCallback(() => {
    commit(null, "Centre the window");
    setSelected(null);
  }, [commit]);

  // ── recording ──
  const [recording, setRecording] = useState(false);
  const [rate, setRateState] = useState<RecordRate>(rememberedRate);
  const setRate = useCallback((r: RecordRate) => {
    rememberedRate = r;
    setRateState(r);
  }, []);
  const samples = useRef<RecordSample[]>([]);
  const recordingRef = useRef(false);
  const livePass = useRef<LivePass | null>(null);

  const finish = useCallback(
    (keep: boolean) => {
      if (!recordingRef.current) return;
      recordingRef.current = false;
      setRecording(false);
      clock.pause();
      clock.setRate(1);
      pointer.current.held = false;
      live.current = null;
      livePass.current = null;
      const pass = samples.current;
      samples.current = [];
      const firstHeld = pass.find((s) => s.held);
      if (!keep || !firstHeld) return;
      commit(recordPass(kfsRef.current, pass, clipRef.current), "Record the window");
      setSelected(null);
      clock.seek(firstHeld.t);
    },
    [clock, commit],
  );

  const toggleRecord = useCallback(() => {
    if (recordingRef.current) {
      finish(true);
      return;
    }
    const { start, end } = clipRef.current;
    let from = Math.max(start, clock.time() - PRE_ROLL);
    if (from >= end - 0.3) from = start;
    samples.current = [];
    pointer.current.held = false;
    livePass.current = { keyframes: kfsRef.current, stretches: [], version: 0 };
    recordingRef.current = true;
    setRecording(true);
    setSelected(null);
    clock.seek(from);
    clock.setRate(rate);
    clock.play();
  }, [clock, rate, finish]);
  const cancelRecord = useCallback(() => finish(false), [finish]);

  // A sample every display frame while recording; the pass ends at the clip's end or when playback stops.
  useEffect(() => {
    if (!recording) return;
    let raf = 0;
    let started = performance.now();
    let lastLive = 0;
    let wasHeld = false;
    const tick = () => {
      if (!recordingRef.current) return;
      const t = clock.time();
      const { end } = clipRef.current;
      const held = pointer.current.held;
      samples.current.push({ t, cx: held ? clamp(pointer.current.cx) : path.at(t), held });
      // The pass as it stands, a few times a second while the button is held, and once more when it's let go.
      const now = performance.now();
      if (livePass.current && (held || wasHeld) && (now - lastLive > 90 || !held)) {
        lastLive = now;
        const stretches: [number, number][] = [];
        let from: number | null = null;
        let prev = 0;
        for (const x of samples.current) {
          if (x.held && from === null) from = x.t;
          if (!x.held && from !== null) {
            stretches.push([from, prev]);
            from = null;
          }
          prev = x.t;
        }
        if (from !== null) stretches.push([from, prev]);
        livePass.current = {
          keyframes: recordPass(kfsRef.current, samples.current, clipRef.current),
          stretches,
          version: livePass.current.version + 1,
        };
      }
      wasHeld = held;
      const stalled = !clock.playing() && performance.now() - started > 400;
      if (t >= end - 0.02 || stalled) {
        finish(true);
        return;
      }
      if (clock.playing()) started = performance.now();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [recording, clock, clamp, path, finish]);

  // Leaving the editor (or the clip) mid-pass keeps nothing.
  useEffect(() => () => {
    if (recordingRef.current) {
      recordingRef.current = false;
      clock.setRate(1);
    }
  }, [clock]);

  useKeyScope("framing", active);
  // Space, wherever focus is (key-scope.ts): ends a recording and keeps it, or plays and pauses the clip.
  useSpaceToPlay(
    "framing",
    () => {
      if (recordingRef.current) finish(true);
      else if (clock.playing()) clock.pause();
      else {
        if (clock.time() >= clipRef.current.end - 0.05) clock.seek(clipRef.current.start);
        clock.play();
      }
    },
    active,
  );
  useHotkeys(
    "framing",
    (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod || e.altKey) return;
      switch (e.key) {
        case "r":
        case "R":
          e.preventDefault();
          toggleRecord();
          return;
        case "Enter":
          // Every change is saved as it's made: Enter is Done (and ends a recording, keeping it).
          e.preventDefault();
          if (recordingRef.current) finish(true);
          else onExit?.();
          return;
        case "Escape":
          e.preventDefault();
          if (recordingRef.current) cancelRecord();
          else if (selected !== null) setSelected(null);
          else onExit?.();
          return;
        case "ArrowLeft":
        case "ArrowRight": {
          e.preventDefault();
          if (recordingRef.current) return;
          clock.pause();
          const { start, end } = clipRef.current;
          const d = (e.shiftKey ? 1 : FRAME) * (e.key === "ArrowLeft" ? -1 : 1);
          clock.seek(Math.min(end, Math.max(start, clock.time() + d)));
          return;
        }
        case ",":
        case ".":
          e.preventDefault();
          step(e.key === "," ? -1 : 1);
          return;
        case "Home":
        case "End":
          e.preventDefault();
          goEdge(e.key === "Home" ? "start" : "end");
          return;
        case "Backspace":
        case "Delete":
          if (selected !== null) {
            e.preventDefault();
            remove(selected);
          }
          return;
      }
    },
    active,
  );

  return {
    keyframes: kfs,
    clip,
    clock,
    path,
    selected,
    select,
    place,
    live,
    move,
    remove,
    step,
    goEdge,
    reset,
    undo,
    redo,
    canUndo: pageUndo ? true : past.length > 0,
    canRedo: pageRedo ? true : future.length > 0,
    recording,
    rate,
    setRate,
    toggleRecord,
    cancelRecord,
    pointer,
    livePass,
    windowFrac,
    clamp,
  };
}
