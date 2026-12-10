/**
 * The hard cuts in a game's recording, found in the background
 * (docs/game-view.md, "Jumps in the video"). After an import, when a game
 * opens in the game view, and when the app starts with a search left
 * unfinished, a recording is looked up by its fingerprint among the scans
 * coaches have shared (video_cut_scans); one nobody has searched is read
 * here, fifteen minutes of video at a time, one recording at a time, with
 * the progress kept on this computer so a search cut short by quitting picks
 * up where it stopped. A finished search is shared.
 *
 * A cloud game's copy is never read whole here: the cloud-games job searches
 * it when it copies the game and shares the cuts, so the copy is only looked
 * up by its fingerprint (a few frames through its signed URL), at once,
 * beside the queue (`lookUpCloud`).
 *
 * Nothing waits on it: the game view warns about jumps once the cuts are in.
 */
import { useEffect, useSyncExternalStore } from "react";
import { CUT_THRESHOLD, findVideoCutScan, saveVideoCutScan } from "@scoutable/shared/lib/video-cut-scans-db";
import type { VideoFingerprint } from "@scoutable/shared/lib/video-fingerprint";
import { DROPOUT_THUMB, isolatedCuts, withoutDropouts } from "@scoutable/shared/lib/video-jumps";
import { trackEvent } from "@/lib/analytics";
import { Sentry } from "@/lib/sentry";
import { isLocalPath, resolveVideoInput } from "@/lib/stream";
import { isCloudVideo } from "@scoutable/shared/lib/cloud-games";
import { createClient } from "@/lib/supabase/client";
import { computeVideoFingerprint } from "@/lib/video-fingerprint";
import { cloudVideoFacts } from "@/lib/cloud-video-facts";
import { base64ToBytes, findCuts, grabFramesParallel } from "@/lib/video-frames";

/** How much video one ffmpeg run reads (find_cuts' own limit): a quit loses at most this much work. */
const CHUNK_S = 900;
/** Recordings whose search isn't finished, by path, so the next start picks them up. */
const PENDING_KEY = "scoutable_cut_scans_pending";
/** One recording's search, by its fingerprint: how far it has read, the cuts so far, and whether it is shared yet. */
const progressKey = (fpKey: string) => `scoutable_cut_scan:${fpKey}`;
/** The recording at a path, by its fingerprint, so its search is found again without reading frames. */
const pathKey = (path: string) => `scoutable_cut_scan_path:${path}`;

interface Progress {
  doneTo: number;
  duration: number;
  cuts: number[];
  shared: boolean;
}

type State = { kind: "scanning" } | { kind: "done"; cuts: number[] } | { kind: "failed" };

const states = new Map<string, State>();
const listeners = new Set<() => void>();
const queue: string[] = [];
let running = false;

/** Told when a recording's cuts are in (lib/library-summary-keep.ts keeps its games' readings then). */
const cutListeners = new Set<(path: string, cuts: number[]) => void>();

export function onCutsFound(listener: (path: string, cuts: number[]) => void): () => void {
  cutListeners.add(listener);
  return () => cutListeners.delete(listener);
}

function set(path: string, state: State) {
  const was = states.get(path);
  states.set(path, state);
  for (const l of listeners) l();
  if (state.kind === "done" && was?.kind !== "done") for (const l of cutListeners) l(path, state.cuts);
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Without storage the search still runs; it just starts over after a quit.
  }
}

function pending(): string[] {
  const list = readJson<unknown>(PENDING_KEY);
  return Array.isArray(list) ? list.filter((p): p is string => typeof p === "string") : [];
}

function setPending(path: string, on: boolean) {
  const list = pending().filter((p) => p !== path);
  writeJson(PENDING_KEY, on ? [...list, path] : list);
}

/** Cuts from two neighbouring chunks, or a retried one, counted once. */
function merged(cuts: number[]): number[] {
  const sorted = [...cuts].sort((a, b) => a - b);
  return sorted.filter((t, i) => i === 0 || t - sorted[i - 1] > 0.5);
}

async function share(fp: VideoFingerprint, progress: Progress) {
  try {
    await saveVideoCutScan(createClient(), fp, progress.cuts, CUT_THRESHOLD);
    writeJson(progressKey(fp.key), { ...progress, shared: true });
  } catch (e) {
    // Kept here unshared: the next look at this recording tries again.
    Sentry.captureException(e, { tags: { feature: "video_cut_scan", step: "share" } });
  }
}

async function scan(path: string) {
  set(path, { kind: "scanning" });
  setPending(path, true);
  const { fingerprint: fp, probe } = await computeVideoFingerprint(path);
  const duration = probe.durationMs / 1000;
  writeJson(pathKey(path), fp.key);
  const saved = readJson<Progress>(progressKey(fp.key));

  // Finished here before: use it, and share it if that didn't go through.
  if (saved && saved.doneTo >= saved.duration) {
    if (!saved.shared) await share(fp, saved);
    setPending(path, false);
    return set(path, { kind: "done", cuts: saved.cuts });
  }
  // Searched by someone already: nothing to read.
  try {
    const found = await findVideoCutScan(createClient(), fp);
    if (found) {
      trackEvent("video_cut_scan_done", { source: "shared", cuts: found.cuts.length, jumps: isolatedCuts(found.cuts).length });
      writeJson(progressKey(fp.key), { doneTo: duration, duration, cuts: found.cuts, shared: true } satisfies Progress);
      setPending(path, false);
      return set(path, { kind: "done", cuts: found.cuts });
    }
  } catch (e) {
    // Offline or the lookup failed: search here; the result is shared when it can be.
    Sentry.captureException(e, { tags: { feature: "video_cut_scan", step: "lookup" } });
  }

  const progress: Progress = saved && saved.duration === duration ? saved : { doneTo: 0, duration, cuts: [], shared: false };
  const startedAt = performance.now();
  while (progress.doneTo < duration) {
    const span = Math.min(CHUNK_S, duration - progress.doneTo);
    const cuts = await findCuts(path, progress.doneTo, span);
    progress.cuts = merged([...progress.cuts, ...cuts]);
    progress.doneTo = Math.min(duration, progress.doneTo + span);
    writeJson(progressKey(fp.key), progress);
  }
  // A lone cut where the picture only went black for a moment is a dropout, not a jump (lib/video-jumps.ts).
  const found = progress.cuts;
  progress.cuts = await withoutDropouts(found, async (times) =>
    (await grabFramesParallel(path, times, { kind: "gray_thumb", ...DROPOUT_THUMB })).map((f) => ({ t: f.t, px: base64ToBytes(f.dataBase64) })),
  );
  writeJson(progressKey(fp.key), progress);
  trackEvent("video_cut_scan_done", {
    source: "local",
    dropouts: found.length - progress.cuts.length,
    cuts: progress.cuts.length,
    jumps: isolatedCuts(progress.cuts).length,
    seconds: Math.round((performance.now() - startedAt) / 1000),
  });
  await share(fp, progress);
  setPending(path, false);
  set(path, { kind: "done", cuts: progress.cuts });
}

async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const path = queue.shift()!;
      try {
        await scan(path);
      } catch (e) {
        // A file that can't be read (moved, deleted) is dropped, not retried forever.
        setPending(path, false);
        set(path, { kind: "failed" });
        Sentry.captureException(e, { tags: { feature: "video_cut_scan", step: "scan" } });
      }
    }
  } finally {
    running = false;
  }
}

/**
 * Headless UI only (docs/headless-ui.md): a spec hands the cuts in through an
 * exposed function, since its videos are not files ffmpeg can read here.
 */
function headlessCuts(): ((path: string) => Promise<number[] | null>) | null {
  if (import.meta.env.MODE !== "headless") return null;
  return (window as unknown as { __headlessCutsFn?: (path: string) => Promise<number[] | null> }).__headlessCutsFn ?? null;
}

/**
 * A cloud game's cuts, as the job shared them: the copy's fingerprint through
 * its signed URL, then the lookup. None shared yet: no cuts, asked again the
 * next time the game opens.
 */
async function lookUpCloud(path: string) {
  set(path, { kind: "scanning" });
  // What the job recorded for the copy, for every coach who has it: one small read, no frames.
  const facts = await cloudVideoFacts(path);
  if (facts?.cuts) return set(path, { kind: "done", cuts: facts.cuts });
  try {
    const { fingerprint: fp } = await computeVideoFingerprint(await resolveVideoInput(path));
    const found = await findVideoCutScan(createClient(), fp);
    if (found) {
      trackEvent("video_cut_scan_done", { source: "shared", cuts: found.cuts.length, jumps: isolatedCuts(found.cuts).length, cloud: true });
      return set(path, { kind: "done", cuts: found.cuts });
    }
    set(path, { kind: "failed" });
  } catch (e) {
    set(path, { kind: "failed" });
    Sentry.captureException(e, { tags: { feature: "video_cut_scan", step: "cloud_lookup" } });
  }
}

/**
 * A file's cuts as this computer knows them, without reading the file: this run's search, or a finished one
 * kept here (found by the path's fingerprint index). Null when the file hasn't been searched here.
 */
export function localCuts(path: string): number[] | null {
  const state = states.get(path);
  if (state?.kind === "done") return state.cuts;
  const fpKey = readJson<string>(pathKey(path));
  const saved = fpKey ? readJson<Progress>(progressKey(fpKey)) : null;
  return saved && saved.doneTo >= saved.duration ? saved.cuts : null;
}

/** Starts finding a recording's cuts, unless it is known or on its way. A file on this computer is searched; a cloud game's copy is looked up. */
export function scanVideoCuts(path: string | null | undefined) {
  if (!path) return;
  const given = headlessCuts();
  if (given) {
    if (states.has(path)) return;
    set(path, { kind: "scanning" });
    void given(path).then((cuts) => set(path, cuts ? { kind: "done", cuts } : { kind: "failed" }));
    return;
  }
  if (isCloudVideo(path)) {
    const state = states.get(path);
    if (!state || state.kind === "failed") void lookUpCloud(path);
    return;
  }
  if (!isLocalPath(path)) return;
  const state = states.get(path);
  if (state && state.kind !== "failed") return;
  if (queue.includes(path)) return;
  queue.push(path);
  set(path, { kind: "scanning" });
  void drain();
}

/** The searches a quit cut short: on again from where they stopped. */
export function resumePendingScans() {
  for (const path of pending()) {
    // A cloud copy is never searched here (an earlier build did): it is looked up when its game opens.
    if (isCloudVideo(path)) setPending(path, false);
    else scanVideoCuts(path);
  }
}

/** A recording's cuts, once found; null while they are being looked for, or when they can't be. Starts the search. */
export function useVideoCuts(path: string | null | undefined): { cuts: number[] | null; scanning: boolean } {
  useEffect(() => scanVideoCuts(path), [path]);
  const state = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (path ? states.get(path) : undefined),
  );
  return { cuts: state?.kind === "done" ? state.cuts : null, scanning: state?.kind === "scanning" };
}
