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
/** A grab that hasn't answered by then gives up, so a stalled file never holds a slot. */
const TIMEOUT_MS = 12000;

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
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    player.muted = true;
    const work = (async () => {
      // Generating needs a loaded item: wait for readyToPlay (or an error) after loading the clip.
      const ready = new Promise<boolean>((resolve) => {
        const sub = player.addListener("statusChange", ({ status, error }) => {
          if (status === "readyToPlay" || status === "error") {
            sub.remove();
            if (__DEV__ && status === "error") console.warn("[clip-frames] load error:", error?.message);
            resolve(status === "readyToPlay");
          }
        });
      });
      await player.replaceAsync({ uri: url });
      if (player.status !== "readyToPlay" && !(await ready)) return "failed" as const;
      const [thumb] = await player.generateThumbnailsAsync(AT_SECONDS, { maxWidth: MAX_WIDTH });
      return thumb ?? ("failed" as const);
    })();
    const timeout = new Promise<"failed">((resolve) => {
      timer = setTimeout(() => resolve("failed"), TIMEOUT_MS);
    });
    const out = await Promise.race([work, timeout]);
    if (__DEV__ && out === "failed") console.warn("[clip-frames] no frame:", url);
    return out;
  } catch (e) {
    if (__DEV__) console.warn("[clip-frames] grab failed:", url.slice(0, 80), e);
    return "failed";
  } finally {
    if (timer) clearTimeout(timer);
    player.release();
  }
}
