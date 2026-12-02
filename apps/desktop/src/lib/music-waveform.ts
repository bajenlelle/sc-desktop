/**
 * A song's loudness over time, for its block on the highlight timeline: decoded once per file with Web Audio (read
 * over stream://, at a low sample rate to keep the memory small) into a peak per twentieth of a second, kept for
 * the session. A file that can't be decoded has no waveform; the block shows without one.
 */
import { useEffect, useState } from "react";
import { streamFileSrc } from "@/lib/stream";

export const PEAKS_PER_SECOND = 20;

const cache = new Map<string, Promise<Float32Array | null>>();

async function decode(path: string): Promise<Float32Array | null> {
  const res = await fetch(streamFileSrc(path));
  if (!res.ok) return null;
  const bytes = await res.arrayBuffer();
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  let ctx: AudioContext;
  try {
    ctx = new Ctx({ sampleRate: 8000 });
  } catch {
    ctx = new Ctx();
  }
  try {
    const audio = await ctx.decodeAudioData(bytes);
    const per = Math.max(1, Math.floor(audio.sampleRate / PEAKS_PER_SECOND));
    const n = Math.ceil(audio.length / per);
    const peaks = new Float32Array(n);
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const data = audio.getChannelData(c);
      for (let i = 0; i < n; i++) {
        let max = 0;
        const end = Math.min(data.length, (i + 1) * per);
        for (let j = i * per; j < end; j++) {
          const v = Math.abs(data[j]);
          if (v > max) max = v;
        }
        if (max > peaks[i]) peaks[i] = max;
      }
    }
    let top = 0;
    for (const v of peaks) top = Math.max(top, v);
    if (top > 0) for (let i = 0; i < n; i++) peaks[i] /= top;
    return peaks;
  } finally {
    void ctx.close().catch(() => {});
  }
}

/** The song's peaks, 0–1, `PEAKS_PER_SECOND` a second; null while decoding or when it can't be. */
export function useMusicPeaks(path: string | null): Float32Array | null {
  const [peaks, setPeaks] = useState<{ path: string; peaks: Float32Array | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    let job = cache.get(path);
    if (!job) {
      job = decode(path).catch(() => null);
      cache.set(path, job);
    }
    void job.then((p) => live && setPeaks({ path, peaks: p }));
    return () => {
      live = false;
    };
  }, [path]);
  return peaks && peaks.path === path ? peaks.peaks : null;
}
