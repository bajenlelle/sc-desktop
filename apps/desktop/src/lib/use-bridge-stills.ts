/**
 * A still of the first frame after every cut of a sequence, for the stage to show while the one video element
 * seeks there (lib/sequence-player.ts): without it the last frame of the clip before stands for a moment, which
 * reads as a small jump. Grabbed with ffmpeg (`grab_frames`), one at a time, and kept for the session by file and
 * second, so a sequence that changes only grabs the cuts it hasn't seen.
 */
import { useEffect, useSyncExternalStore } from "react";
import { isSeamless, type Sequence } from "@scoutable/shared/lib/highlight-sequence";
import { grabFrames } from "@/lib/video-frames";

const stills = new Map<string, string | null>();
const listeners = new Set<() => void>();
let version = 0;
const queue: { file: string; at: number }[] = [];
let running = false;

export const bridgeKey = (file: string, at: number) => `${file}|${at.toFixed(3)}`;

function notify() {
  version++;
  for (const l of listeners) l();
}

async function pump() {
  if (running) return;
  running = true;
  while (queue.length > 0) {
    const { file, at } = queue.shift()!;
    const key = bridgeKey(file, at);
    try {
      const [frame] = await grabFrames(file, { kind: "times", times: [at] }, { kind: "jpeg", width: 960, quality: 4 });
      stills.set(key, frame ? `data:image/jpeg;base64,${frame.dataBase64}` : null);
    } catch {
      // No still: the stage shows the video as it is during that cut.
      stills.set(key, null);
    }
    notify();
  }
  running = false;
}

/** The places in the sequence the video jumps to. */
export function cutsOf(sequence: Sequence): { file: string; at: number }[] {
  return sequence.spans.flatMap((s, i) => {
    const before = sequence.spans[i - 1];
    return s.kind === "play" && before?.kind !== "hold" && !isSeamless(before, s) ? [{ file: s.file, at: s.srcFrom }] : [];
  });
}

/** The still for a cut, once it's grabbed. */
export function useBridgeStills(sequence: Sequence, enabled = true): (file: string, at: number) => string | null {
  useEffect(() => {
    if (!enabled) return;
    for (const c of cutsOf(sequence)) {
      const key = bridgeKey(c.file, c.at);
      if (stills.has(key)) continue;
      stills.set(key, null);
      queue.push(c);
    }
    void pump();
  }, [sequence, enabled]);
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
  return (file, at) => (enabled ? (stills.get(bridgeKey(file, at)) ?? null) : null);
}
