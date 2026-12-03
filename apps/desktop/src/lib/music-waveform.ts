/**
 * A song's loudness over time, for its block on the highlight timeline: a peak per twentieth of a second from the
 * song decoded in memory (song-audio.ts, the same buffer the preview plays), kept for the session. A song that can't
 * be read or decoded has no waveform; the block shows without one.
 */
import { useEffect, useState } from "react";
import { loadSong } from "@/lib/song-audio";
import { streamFileSrc } from "@/lib/stream";

export const PEAKS_PER_SECOND = 20;

const cache = new Map<string, Promise<Float32Array | null>>();

async function peaksOf(path: string): Promise<Float32Array | null> {
  const audio = await loadSong(path, streamFileSrc(path));
  if (!audio) return null;
  const per = Math.max(1, Math.floor(audio.sampleRate / PEAKS_PER_SECOND));
  const n = Math.ceil(audio.length / per);
  const peaks = new Float32Array(n);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const data = audio.getChannelData(c);
    for (let i = 0; i < n; i++) {
      let max = 0;
      const end = Math.min(data.length, (i + 1) * per);
      // Every fourth sample is plenty for a peak a twentieth of a second wide.
      for (let j = i * per; j < end; j += 4) {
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
}

/** The song's peaks, 0–1, `PEAKS_PER_SECOND` a second; null while decoding or when it can't be. */
export function useMusicPeaks(path: string | null): Float32Array | null {
  const [peaks, setPeaks] = useState<{ path: string; peaks: Float32Array | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    let job = cache.get(path);
    if (!job) {
      job = peaksOf(path).catch(() => null);
      cache.set(path, job);
    }
    void job.then((p) => live && setPeaks({ path, peaks: p }));
    return () => {
      live = false;
    };
  }, [path]);
  return peaks && peaks.path === path ? peaks.peaks : null;
}
