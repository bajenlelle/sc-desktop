/**
 * Cloud games' video (packages/shared/lib/cloud-games.ts): a game whose
 * `videoUrl` is `cloud:<key>` plays and cuts from a presigned GET of our
 * private bucket, which the `cloud-games` function signs for the game's
 * owner for 12 hours. Signed URLs live only here, in memory: the stored
 * `videoUrl` stays `cloud:<key>` because every save writes it back.
 *
 * Requests made in the same tick go out as one call; a URL is signed again
 * when it has less than an hour left, and the player asks for a fresh one
 * when the old one stops loading (`refreshCloudVideo`).
 */
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { cloudVideoKey, isCloudVideo } from "@scoutable/shared/lib/cloud-games";
import { invokeEdgeFunction } from "@scoutable/shared/lib/edge-function";

/** Re-sign when less than this is left of a URL's life. */
const MIN_LIFE_MS = 60 * 60 * 1000;

interface Signed {
  url: string;
  expiresAtMs: number;
}

const signed = new Map<string, Signed>();
let queued = new Map<string, Array<{ resolve: (url: string) => void; reject: (e: Error) => void }>>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function fresh(key: string): string | null {
  const s = signed.get(key);
  return s && s.expiresAtMs - Date.now() > MIN_LIFE_MS ? s.url : null;
}

async function flush(): Promise<void> {
  flushTimer = null;
  const batch = queued;
  queued = new Map();
  const keys = [...batch.keys()];
  for (let i = 0; i < keys.length; i += 50) {
    const part = keys.slice(i, i + 50);
    const res = await invokeEdgeFunction<{ urls: Record<string, { url: string; expiresAt: string }> }>(createClient(), "cloud-games", {
      action: "play_url",
      keys: part,
    });
    for (const key of part) {
      const waiters = batch.get(key) ?? [];
      const got = res.ok ? res.data.urls?.[key] : undefined;
      if (got) {
        signed.set(key, { url: got.url, expiresAtMs: Date.parse(got.expiresAt) || Date.now() + 11 * 3600 * 1000 });
        for (const w of waiters) w.resolve(got.url);
      } else {
        const error = new Error(res.ok ? "This game's video isn't available to you." : `Couldn't reach the game's video (${res.error}).`);
        for (const w of waiters) w.reject(error);
      }
    }
  }
  for (const l of listeners) l();
}

/** A playable https URL for a `cloud:` video; throws when the caller may not play it or the service can't be reached. */
export function signCloudVideo(videoUrl: string): Promise<string> {
  const key = cloudVideoKey(videoUrl);
  if (!key) return Promise.reject(new Error("Not a cloud video"));
  const hit = fresh(key);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve, reject) => {
    const waiters = queued.get(key) ?? [];
    waiters.push({ resolve, reject });
    queued.set(key, waiters);
    if (!flushTimer) flushTimer = setTimeout(() => void flush(), 0);
  });
}

/** Forget a URL that stopped loading, so the next ask signs a new one. */
export function refreshCloudVideo(videoUrl: string): void {
  const key = cloudVideoKey(videoUrl);
  if (key) signed.delete(key);
}

/** The signed URL if one is on hand, without asking. */
export function cachedCloudVideo(videoUrl: string): string | null {
  const key = cloudVideoKey(videoUrl);
  return key ? fresh(key) : null;
}

/**
 * What a <video> can load for a stored video: a cloud game's signed URL once
 * it is signed (null meanwhile), anything else through `local` (the stream
 * protocol for a path, the URL itself for http).
 */
export function useCloudVideoSrc(videoUrl: string | null | undefined, local: (url: string) => string): string | null {
  const cloud = isCloudVideo(videoUrl);
  const [, bump] = useState(0);
  useEffect(() => {
    if (!cloud || !videoUrl) return;
    let live = true;
    const onChange = () => live && bump((n) => n + 1);
    listeners.add(onChange);
    if (!cachedCloudVideo(videoUrl)) signCloudVideo(videoUrl).then(onChange, (e) => console.warn("[cloud-video]", e));
    // Sign again before the URL runs out on a long session.
    const timer = window.setInterval(() => {
      if (!cachedCloudVideo(videoUrl)) void signCloudVideo(videoUrl).then(onChange, () => {});
    }, 10 * 60 * 1000);
    return () => {
      live = false;
      listeners.delete(onChange);
      window.clearInterval(timer);
    };
  }, [cloud, videoUrl]);
  if (!videoUrl) return null;
  if (!cloud) return local(videoUrl);
  const key = cloudVideoKey(videoUrl);
  // A URL with under an hour left still plays; the interval signs the next one.
  return key ? signed.get(key)?.url ?? null : null;
}
