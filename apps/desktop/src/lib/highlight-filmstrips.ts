/**
 * Filmstrips for the highlight timeline: a small frame of the game's video every second, grabbed with ffmpeg
 * (`grab_frames` Range: one process for a whole stretch) and kept for the session per file and second. A clip
 * asks for its stretch with some room on each side (what a trim reveals), and only the seconds not grabbed yet are
 * asked for, so a trim, a split or a copy reuses what's there. Two grabs at a time, the latest asked first.
 *
 * Frames are the whole 16:9 picture; a 9:16 clip shows each one cut to its window with CSS (object-position),
 * so one strip serves both shapes and follows a reframe without grabbing again.
 */
import { useEffect, useSyncExternalStore } from "react";
import { grabFrames } from "@/lib/video-frames";

const WIDTH = 192;
const QUALITY = 6;
const AT_ONCE = 2;
/** The longest stretch one grab asks for (the sidecar takes up to 120 s). */
const CHUNK = 60;

const frames = new Map<string, Map<number, string | null>>();
const listeners = new Set<() => void>();
let version = 0;
const queue: { file: string; from: number; to: number }[] = [];
let running = 0;

function notify() {
  version++;
  for (const l of listeners) l();
}

function secondsOf(file: string): Map<number, string | null> {
  let m = frames.get(file);
  if (!m) frames.set(file, (m = new Map()));
  return m;
}

function pump() {
  while (running < AT_ONCE && queue.length > 0) {
    const job = queue.pop()!;
    running++;
    const have = secondsOf(job.file);
    grabFrames(job.file, { kind: "range", start: job.from, duration: job.to - job.from, fps: 1 }, { kind: "jpeg", width: WIDTH, quality: QUALITY })
      .then((got) => {
        for (const f of got) have.set(Math.round(f.t), `data:image/jpeg;base64,${f.dataBase64}`);
      })
      .catch(() => {
        // No frames: the clip shows its plain colour there.
      })
      .finally(() => {
        running--;
        notify();
        pump();
      });
  }
}

/** Asks for the seconds from `from` to `to` of `file` that aren't grabbed or asked for yet. */
function request(file: string, from: number, to: number) {
  const have = secondsOf(file);
  let start: number | null = null;
  const flush = (end: number) => {
    if (start === null) return;
    for (let s = start; s < end; s += CHUNK) queue.push({ file, from: s, to: Math.min(end, s + CHUNK) });
    start = null;
  };
  const first = Math.max(0, Math.floor(from));
  const last = Math.ceil(to);
  for (let s = first; s <= last; s++) {
    if (have.has(s)) {
      flush(s);
      continue;
    }
    have.set(s, null);
    if (start === null) start = s;
  }
  flush(last + 1);
  pump();
}

export interface FilmFrame {
  /** Source second. */
  t: number;
  url: string;
}

/** The frames grabbed so far of `file` between two source seconds; asks for the rest. */
export function useFilmstrip(file: string | null, from: number, to: number): FilmFrame[] {
  const lo = Math.max(0, Math.floor(from));
  const hi = Math.ceil(to);
  useEffect(() => {
    if (file) request(file, lo, hi);
  }, [file, lo, hi]);
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
  if (!file) return [];
  const have = frames.get(file);
  if (!have) return [];
  const out: FilmFrame[] = [];
  for (let s = lo; s <= hi; s++) {
    const url = have.get(s);
    if (url) out.push({ t: s, url });
  }
  return out;
}
