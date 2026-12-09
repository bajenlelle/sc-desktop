/**
 * Real frames from clips, for rows and cards (the web's ClipFrame: a muted
 * video at 1 s). On the phone a frame is a still that expo-video grabs from
 * the clip's file (`generateThumbnailsAsync`), so no video view stays
 * mounted per row. Grabs run two at a time, newest request first, and each
 * clip's frame is kept for the session (a failure too, so a broken file is
 * tried once).
 */
import { createVideoPlayer, type VideoThumbnail } from "expo-video";

type Entry = VideoThumbnail | "failed";

const cache = new Map<string, Entry>();
const waiting = new Map<string, ((e: Entry) => void)[]>();
const queue: string[] = [];
let running = 0;
const MAX_RUNNING = 2;
const AT_SECONDS = 1;
const MAX_WIDTH = 480;

/** The frame already grabbed for this clip, if any. */
export function cachedFrame(url: string): Entry | undefined {
  return cache.get(url);
}

/** A frame from the clip at 1 s; resolves "failed" when the file can't give one. */
export function loadFrame(url: string): Promise<Entry> {
  const hit = cache.get(url);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => {
    const list = waiting.get(url);
    if (list) {
      list.push(resolve);
      return;
    }
    waiting.set(url, [resolve]);
    queue.unshift(url);
    pump();
  });
}

function pump() {
  while (running < MAX_RUNNING && queue.length > 0) {
    const url = queue.shift()!;
    running += 1;
    grab(url)
      .then((entry) => {
        cache.set(url, entry);
        for (const r of waiting.get(url) ?? []) r(entry);
        waiting.delete(url);
      })
      .finally(() => {
        running -= 1;
        pump();
      });
  }
}

async function grab(url: string): Promise<Entry> {
  const player = createVideoPlayer(null);
  try {
    player.muted = true;
    await player.replaceAsync({ uri: url });
    const [thumb] = await player.generateThumbnailsAsync(AT_SECONDS, { maxWidth: MAX_WIDTH });
    return thumb ?? "failed";
  } catch {
    return "failed";
  } finally {
    player.release();
  }
}
