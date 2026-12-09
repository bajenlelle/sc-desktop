import { invoke } from "@tauri-apps/api/core";
import { isLocalPath, resolveVideoInput } from "@/lib/stream";
import { isCloudVideo } from "@scoutable/shared/lib/cloud-games";
import { probeVideoPath, videoBasename } from "@/lib/video-probe";
import { uploadToR2 } from "@/lib/r2-upload";
import { replaceClipR2Url, updateClipR2Url } from "@/lib/playlists-db";
import { clipBounds, clipShipKey, computeVideoTime } from "@scoutable/shared/lib/clip-timing";
import type { ClipShipFailure, ClipShipResult } from "@scoutable/shared/lib/ship-result";
import { isExportCancelled } from "@scoutable/shared/lib/export-progress";
import type { ExportSegment } from "@/lib/export";
import type { Playlist } from "@/types/match";

type ClipSegment = Extract<ExportSegment, { kind: "clip" }>;

/**
 * Clip & Ship: per-clip pipeline.
 *
 * For each clip segment: export with ship-quality FFmpeg settings (960×540,
 * CRF 28), upload to R2, persist the URL to playlist_clips.r2_url, delete
 * the temp file (best-effort). Serial on purpose — the ffmpeg sidecar is the
 * bottleneck and one video file at a time keeps disk/IPC pressure sane.
 *
 * Failure containment: a failing clip is recorded and the loop continues;
 * failed clips get ONE automatic retry pass at the end. The returned result
 * carries what shipped, what failed (after retry), and every uploaded URL so
 * callers can patch their in-memory playlist — which is also what makes a
 * user-driven "try again" idempotent.
 *
 * Idempotent: clips that already have r2Url on their PlaylistClipItem are
 * skipped — safe because anything that invalidates an upload's CONTENT clears
 * the r2Url first (a sync change re-cuts moved clips with opts.replace, see
 * lib/sync-change.ts, and hides those it can't; a trim nulls it for the clip via
 * clearShippedClip). Each upload reports the offsets it was cut at, so a
 * caller can tell a clip that was trimmed while it uploaded. With
 * opts.replace a clip is cut again even when it has an r2Url (a sync change
 * moved its cut); the new URL replaces the old only once it is uploaded, and
 * only while the clip still holds the old one (a trim made meanwhile wins).
 * Aborting via opts.signal stops the clip being
 * cut (cancel_export kills its ffmpeg) or uploaded, and reports aborted:
 * never a failure.
 */
export async function clipAndShip(
  playlist: Playlist,
  segments: ExportSegment[],
  preRoll: number,
  postRoll: number,
  opts?: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal; replace?: boolean },
): Promise<ClipShipResult> {
  const clipSegments = segments.filter((s): s is ClipSegment => s.kind === "clip");

  // Programming/state error, not a per-clip failure: a clip cuts from a
  // file on disk or a cloud game's copy, so surface anything else before
  // touching anything.
  for (const seg of clipSegments) {
    if (!isLocalPath(seg.videoPath) && !isCloudVideo(seg.videoPath))
      throw new Error(`Clip & Ship requires a local video file (got: ${seg.videoPath})`);
  }
  // Machine-switch guard: a moved/deleted file would otherwise fail every
  // clip twice (the run + the automatic retry) with raw ffmpeg stderr.
  {
    const paths = [...new Set(clipSegments.map((s) => s.videoPath).filter(isLocalPath))];
    const probes = await Promise.all(paths.map((p) => probeVideoPath(p)));
    const gone = paths.find((_, i) => probes[i].status !== "ok");
    if (gone) {
      throw new Error(
        `The video file for "${videoBasename(gone)}" can't be found — open the game and locate it.`,
      );
    }
  }
  // What ffmpeg reads: the path, or a cloud game's signed URL (signed again
  // per clip: a long send can outlast one, and a fresh one is cached).
  const inputOf = (videoPath: string) => resolveVideoInput(videoPath);

  const tempDir = await invoke<string>("get_temp_dir");
  const total = clipSegments.length;
  const result: ClipShipResult = { shipped: 0, skipped: 0, failures: [], uploaded: [], aborted: false };
  /** Uploaded during this run — keeps the retry pass from re-uploading. */
  const uploadedKeys = new Set<string>();
  let done = 0;

  async function shipOne(seg: ClipSegment): Promise<ClipShipFailure | null> {
    const { event, syncPoint } = seg;
    const t = computeVideoTime(event, syncPoint);
    if (t === null) {
      result.skipped++;
      return null;
    }
    const { start, end } = clipBounds(t, preRoll, postRoll, seg.preRollOffset, seg.postRollOffset);

    // Idempotent: skip if this clip was already uploaded (persisted state or
    // earlier in this run).
    const itemKey = `${seg.matchId}:${event.eventId}`;
    const existingClip = playlist.items.find(
      (item) =>
        item.type === "clip" &&
        item.matchId === seg.matchId &&
        item.eventId === event.eventId
    );
    if ((!opts?.replace && existingClip?.type === "clip" && existingClip.r2Url) || uploadedKeys.has(itemKey)) {
      result.skipped++;
      return null;
    }

    // The cut runs as a job abort can stop where it is. Its id also names the
    // temp file: sends for several playlists run at once (leaving the game),
    // and two cuts in the same millisecond must not write one file.
    const jobId = crypto.randomUUID();
    const tempPath = `${tempDir}/sc_ship_${jobId}.mp4`;
    const stopCut = () => void invoke<boolean>("cancel_export", { id: jobId }).catch(() => {});
    opts?.signal?.addEventListener("abort", stopCut, { once: true });
    try {
      await invoke<void>("export_clip_for_ship", {
        videoPath: await inputOf(seg.videoPath),
        start,
        end,
        outputPath: tempPath,
        jobId,
      });

      // Effective totals (base roll + per-clip offset) plus the computed
      // start — the key format is pinned by a golden test in shared, and the
      // start makes a re-synced game upload to a FRESH url (no cache can
      // serve the old cut).
      const key = clipShipKey(
        seg.matchId,
        event.eventId,
        preRoll + (seg.preRollOffset ?? 0),
        postRoll + (seg.postRollOffset ?? 0),
        start,
      );
      const r2Url = await uploadToR2(tempPath, key, undefined, opts?.signal);

      // Persist the URL BEFORE deleting the temp file: a failed delete must
      // never leave an uploaded clip invisible (URL unrecorded).
      const previousUrl = existingClip?.type === "clip" ? existingClip.r2Url : undefined;
      if (opts?.replace && previousUrl) {
        if (!(await replaceClipR2Url(playlist.id, seg.matchId, event.eventId, r2Url, previousUrl))) {
          result.skipped++; // trimmed or re-uploaded meanwhile: that newer state stands
          return null;
        }
      } else {
        await updateClipR2Url(playlist.id, seg.matchId, event.eventId, r2Url);
      }
      uploadedKeys.add(itemKey);
      result.shipped++;
      result.uploaded.push({
        matchId: seg.matchId,
        eventId: event.eventId,
        r2Url,
        preRollOffset: seg.preRollOffset ?? 0,
        postRollOffset: seg.postRollOffset ?? 0,
      });
      return null;
    } catch (e) {
      if (opts?.signal?.aborted || isExportCancelled(e)) return null; // stopped, not a failure
      return {
        matchId: seg.matchId,
        eventId: event.eventId,
        message: e instanceof Error ? e.message : String(e),
      };
    } finally {
      opts?.signal?.removeEventListener("abort", stopCut);
      await invoke<void>("delete_file", { path: tempPath }).catch(() => {});
    }
  }

  // `done` counts RESOLVED clips (shipped, skipped, or terminally failed) —
  // not attempts. A first-pass failure isn't resolved until its retry below
  // settles it, so the bar keeps moving through the retry pass instead of
  // parking at 100% while retries run.
  const firstPassFailures: Array<{ seg: ClipSegment; failure: ClipShipFailure }> = [];
  for (const seg of clipSegments) {
    if (opts?.signal?.aborted) {
      result.aborted = true;
      return result;
    }
    const failure = await shipOne(seg);
    if (failure) {
      firstPassFailures.push({ seg, failure });
    } else {
      done++;
      opts?.onProgress?.(done, total);
    }
  }

  // One automatic retry over the failures — transient network/disk hiccups
  // shouldn't need a human decision.
  for (const { seg, failure } of firstPassFailures) {
    if (opts?.signal?.aborted) {
      result.aborted = true;
      result.failures.push(failure);
      continue;
    }
    const retryFailure = await shipOne(seg);
    if (retryFailure) result.failures.push(retryFailure);
    done++;
    opts?.onProgress?.(done, total);
  }

  if (opts?.signal?.aborted) result.aborted = true;
  return result;
}
