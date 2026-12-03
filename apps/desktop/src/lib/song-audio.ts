/**
 * A highlight's song in memory: the file read whole over stream:// (in the ranges its handler serves, 4 MiB at a
 * time; a request without a range gets only the first piece) and decoded once with Web Audio, kept for the session.
 *
 * The preview plays it from here (use-preview-sound.ts) instead of streaming it on an <audio> element: an <audio>
 * reading a WAV over stream:// could wait forever for a range while AVFoundation held its player lock, and WebKit's
 * media process, and with it the whole page, froze on the next play() (2026-12-02, sampled). The waveform reads the
 * same buffer.
 */

/** A song longer than this isn't loaded for the preview (the export still uses it), bytes. */
const MAX_BYTES = 400 * 1024 * 1024;

let shared: AudioContext | null = null;

/** The app's one AudioContext for the preview's song. */
export function songContext(): AudioContext | null {
  if (shared) return shared;
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  shared = new Ctx();
  return shared;
}

/** The whole file at `url`, read range by range. */
export async function readRanged(url: string, maxBytes = MAX_BYTES): Promise<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  let at = 0;
  let total: number | null = null;
  for (;;) {
    const res = await fetch(url, { headers: { Range: `bytes=${at}-` } });
    if (!res.ok) throw new Error(`Couldn't read the file (${res.status})`);
    const range = res.headers.get("content-range");
    const m = range ? /\/(\d+)$/.exec(range) : null;
    total = m ? Number(m[1]) : (total ?? null);
    if (total !== null && total > maxBytes) throw new Error("The song is too long to preview");
    const part = new Uint8Array(await res.arrayBuffer());
    if (part.byteLength === 0) break;
    parts.push(part);
    at += part.byteLength;
    // A plain 200 is the whole file at once; a 206 says how much there is in all.
    if (res.status !== 206 || total === null || at >= total) break;
  }
  const out = new Uint8Array(at);
  let k = 0;
  for (const p of parts) {
    out.set(p, k);
    k += p.byteLength;
  }
  return out.buffer;
}

const cache = new Map<string, Promise<AudioBuffer | null>>();

/** The song at `path`, decoded; null when it can't be read or decoded. */
export function loadSong(path: string, url: string): Promise<AudioBuffer | null> {
  let job = cache.get(path);
  if (!job) {
    job = (async () => {
      const ctx = songContext();
      if (!ctx) return null;
      const bytes = await readRanged(url);
      return await ctx.decodeAudioData(bytes);
    })().catch(() => null);
    cache.set(path, job);
  }
  return job;
}
