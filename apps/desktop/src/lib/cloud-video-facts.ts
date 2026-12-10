/**
 * What is known about a cloud game's copy, once for every coach who has it
 * (docs/cloud-games.md): its length and its hard cuts, kept by the
 * cloud-games job in cloud_game_videos and read through the RPC
 * cloud_video_facts, for the caller's own cloud games only. Nothing here
 * reads the copy itself.
 *
 * Asks made in the same tick go out as one call; an answer is kept for the
 * session. Cuts null = the job hasn't searched the copy yet (asked again the
 * next session).
 */
import { cloudVideoKey } from "@scoutable/shared/lib/cloud-games";
import { createClient } from "@/lib/supabase/client";

export interface VideoFacts {
  durationS: number | null;
  cuts: number[] | null;
}

const known = new Map<string, VideoFacts | null>();
let queued = new Map<string, Array<(facts: VideoFacts | null) => void>>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function flush(): Promise<void> {
  flushTimer = null;
  const batch = queued;
  queued = new Map();
  const keys = [...batch.keys()];
  for (let i = 0; i < keys.length; i += 200) {
    const part = keys.slice(i, i + 200);
    const { data, error } = await createClient().rpc("cloud_video_facts", { p_keys: part });
    const rows = new Map<string, VideoFacts>();
    if (!error) {
      for (const r of (data ?? []) as { r2_key: string; duration_s: number | null; cuts: number[] | null }[]) {
        rows.set(r.r2_key, { durationS: r.duration_s ?? null, cuts: Array.isArray(r.cuts) ? r.cuts.map(Number) : null });
      }
    }
    for (const key of part) {
      const facts = rows.get(key) ?? null;
      // A failed read (offline, a database without the RPC) isn't kept: the next ask tries again.
      if (!error) known.set(key, facts);
      for (const resolve of batch.get(key) ?? []) resolve(facts);
    }
  }
}

/** The copy's length and cuts as the job recorded them; null when there is nothing on record for this video. */
export function cloudVideoFacts(videoUrl: string): Promise<VideoFacts | null> {
  const key = cloudVideoKey(videoUrl);
  if (!key) return Promise.resolve(null);
  if (known.has(key)) return Promise.resolve(known.get(key) ?? null);
  return new Promise((resolve) => {
    const waiters = queued.get(key) ?? [];
    waiters.push(resolve);
    queued.set(key, waiters);
    if (!flushTimer) flushTimer = setTimeout(() => void flush(), 0);
  });
}
