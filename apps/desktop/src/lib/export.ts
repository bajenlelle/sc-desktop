import { videoFileName } from "@scoutable/shared/lib/file-name";
import type { PlannedMusic } from "@scoutable/shared/lib/highlight-export-plan";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { isLocalPath, resolveVideoInput } from "@/lib/stream";
import { isCloudVideo } from "@scoutable/shared/lib/cloud-games";
import { probeVideoDuration, probeVideoPath, videoBasename } from "@/lib/video-probe";
import { clipBounds, computeVideoTime } from "@scoutable/shared/lib/clip-timing";
import { cxAt, toSegmentKeyframes, type CropKeyframe } from "@scoutable/shared/lib/crop-path";
import { heldZooms, segmentZooms, zoomAt, zoomOffset, type ZoomSection } from "@scoutable/shared/lib/highlight-zoom";
import { drawingStep, type ClipDrawing } from "@scoutable/shared/lib/clip-drawing";
import { segmentTimeline, type SlowSection } from "@scoutable/shared/lib/clip-timeline";
import { isExportCancelled, type ExportProgress } from "@scoutable/shared/lib/export-progress";
import { fallbackText, type StatsCardSpec } from "@scoutable/shared/lib/stats-card";
import type { CardAspect } from "@scoutable/shared/lib/card-layout";
import { cardPngBase64, clipCaptionPngBase64, clipDrawingPhases, type DrawingPhase } from "@/lib/card-painter";
import type { PlayByPlayEvent, SyncPoint } from "@/types/match";

export type { ExportProgress };

export interface ExportOptions {
  /** Per-segment render progress, then one "stitching" notification for the final concat pass. */
  onProgress?: (progress: ExportProgress) => void;
  /**
   * Aborting stops the render where it is: the Rust side kills ffmpeg and
   * deletes what it made, and the call rejects with an AbortError.
   */
  signal?: AbortSignal;
  /** Save to computer: the save panel returned a path and rendering starts. */
  onPathChosen?: () => void;
  /** No 0.25 s fades between segments: a player highlight cuts on the action. */
  hardCuts?: boolean;
  /** A song mixed under the whole video (a highlight's music). */
  music?: PlannedMusic | null;
}

/** What an export that was stopped rejects with; see isExportCancelled. */
function exportStopped(): DOMException {
  return new DOMException("Export stopped", "AbortError");
}

/**
 * The one door to the Rust export command. A nonce keys this invocation: its
 * "export-progress" events (a save-export and a send-to-phone render can
 * overlap, so a listener never consumes another export's stream), and the
 * job `cancel_export` stops.
 */
async function invokeExportPlaylist(
  rustSegments: RustSegment[],
  outputPath: string,
  watermark: boolean,
  vertical: boolean,
  opts?: ExportOptions,
): Promise<void> {
  const { onProgress, signal, hardCuts, music } = opts ?? {};
  if (signal?.aborted) throw exportStopped();
  const progressId = crypto.randomUUID();
  const unlisten = onProgress
    ? await listen<ExportProgress & { id: string }>("export-progress", (event) => {
        if (event.payload.id !== progressId) return;
        const { phase, done, total } = event.payload;
        onProgress({ phase, done, total });
      })
    : null;
  const stop = () => void invoke<boolean>("cancel_export", { id: progressId }).catch(() => {});
  signal?.addEventListener("abort", stop, { once: true });
  try {
    await invoke<void>("export_playlist", {
      segments: rustSegments,
      outputPath,
      watermark,
      vertical,
      progressId,
      ...(hardCuts ? { hardCuts: true } : {}),
      ...(music ? { music } : {}),
    });
  } catch (e) {
    throw isExportCancelled(e) ? exportStopped() : e;
  } finally {
    signal?.removeEventListener("abort", stop);
    unlisten?.();
  }
}

export type ExportSegment =
  | {
      kind: 'clip'; videoPath: string; matchId: string; event: PlayByPlayEvent; syncPoint: SyncPoint;
      preRollOffset?: number; postRollOffset?: number; cropKeyframes?: CropKeyframe[];
      /** The coach's note, burned in as a pill for the whole clip. */
      note?: string;
      /** Drawings (absolute source time): each holds its frame with the drawing over it. */
      drawings?: ClipDrawing[];
      /** Slow-motion sections (absolute source time). */
      slowMotion?: SlowSection[];
      /**
       * Full-frame transparent PNGs (base64, the export's size) drawn over the clip, on top of everything else:
       * a highlight's name and stat line, its play labels. `from`/`to` are seconds of the rendered clip; the
       * whole clip when left out.
       */
      overlays?: { pngBase64: string; from?: number; to?: number }[];
    }
  /**
   * A stretch of a video by its own seconds (a highlight project's clip, lib/highlight-export.ts): no play, sync or
   * rolls in between. Everything on it (pan, drawings, slow motion) is in absolute source seconds too.
   */
  | {
      kind: 'range'; videoPath: string; matchId: string; start: number; end: number;
      /** Its sound, 0..1; as recorded when left out. */
      volume?: number;
      cropKeyframes?: CropKeyframe[];
      /** Stretches zoomed in on a point, in source seconds. */
      zooms?: ZoomSection[];
      drawings?: ClipDrawing[];
      slowMotion?: SlowSection[];
      overlays?: { pngBase64: string; from?: number; to?: number }[];
      /**
       * A coach's own clip in a playlist (docs/custom-clips.md): it is cut as a play's clip is (its slow motion
       * starts and stops sharp, the sound as recorded), and its note is burned in as a play's is.
       */
      playlist?: {
        note?: string;
        /** Set when the segment is cut for the cloud (clip-and-ship): the clip and the row's trim it was cut with. */
        clipId?: string;
        preRollOffset?: number;
        postRollOffset?: number;
      };
    }
  | { kind: 'text'; text: string; durationSeconds: number; card?: StatsCardSpec }
  /** A still the app drew (base64 PNG, the export's size), shown for a while: a highlight's end card. */
  /** `unmarked`: a card that shows the brand itself (a highlight's end card): no watermark over it when it's last. */
  | { kind: 'image'; pngBase64: string; durationSeconds: number; unmarked?: boolean };

// Legacy interface kept for callers that haven't migrated yet
export interface ExportItem {
  videoPath: string;
  event: PlayByPlayEvent;
  syncPoint: SyncPoint;
  preRollOffset?: number;
  postRollOffset?: number;
}

/** A full-frame transparent PNG at the export size, over the clip between two times of the rendered clip. */
interface RustOverlay {
  png_base64: string;
  /** One loop of an overlay that moves, repeated over its window in place of `png_base64`. */
  loop_base64?: string[];
  from_seconds: number;
  to_seconds: number;
}

/** A drawing over its window, phase by phase. */
function drawingOverlays(w: { from: number; to: number }, phases: DrawingPhase[]): RustOverlay[] {
  return phases
    .filter((p) => w.from + p.from < w.to)
    .map((p, k, shown) => ({
      png_base64: p.png,
      ...(p.frames ? { loop_base64: p.frames } : {}),
      from_seconds: w.from + p.from,
      // A window ends before its end (lib.rs): the next starts on the same number, so every frame has exactly one.
      to_seconds: k + 1 < shown.length ? w.from + shown[k + 1].from : w.to,
    }));
}

/** One piece of the clip's timeline (clip-timeline.ts segmentTimeline): played at `speed`, then held. */
/** A piece of a clip segment (clip-timeline.ts): `speed_to` eases toward another speed; `muted` drops the game's sound in a slow stretch. */
interface RustPiece { from_seconds: number; to_seconds: number; speed: number; speed_to?: number; hold_seconds: number; muted?: boolean }

type RustSegment =
  | {
      kind: 'clip';
      video_path: string;
      start: number;
      end: number;
      crop_keyframes?: CropKeyframe[];
      overlays?: RustOverlay[];
      pieces?: RustPiece[];
      volume?: number;
      zooms?: Omit<ZoomSection, 'id'>[];
      pitch_slow?: boolean;
    }
  | { kind: 'text'; text: string; duration_seconds: number }
  | { kind: 'image'; png_base64: string; duration_seconds: number; unmarked?: boolean };

/** A segment that plays a video: a playlist's clip or a project's stretch. */
type VideoSegment = Extract<ExportSegment, { kind: 'clip' | 'range' }>;
const isVideo = (s: ExportSegment): s is VideoSegment => s.kind === 'clip' || s.kind === 'range';

/** Where a video segment sits in its file, seconds; null for a clip its sync can't place. */
function videoBounds(seg: VideoSegment, preRoll: number, postRoll: number): { start: number; end: number } | null {
  if (seg.kind === 'range') return seg.end > seg.start ? { start: seg.start, end: seg.end } : null;
  const t = computeVideoTime(seg.event, seg.syncPoint);
  return t === null ? null : clipBounds(t, preRoll, postRoll, seg.preRollOffset, seg.postRollOffset);
}

/**
 * Cards are drawn by the app (card-painter), so the export shows exactly
 * what the stage did. If drawing fails, the card still renders through
 * Rust's own text card; a stats card then shows its fallback line.
 */
async function cardSegment(
  seg: Extract<ExportSegment, { kind: 'text' }>,
  vertical: boolean,
): Promise<RustSegment> {
  try {
    const png = await cardPngBase64(seg, vertical ? "9:16" : "16:9");
    return { kind: 'image', png_base64: png, duration_seconds: seg.durationSeconds };
  } catch (e) {
    console.warn("Card drawing failed; exporting it as plain text", e);
    const text = seg.card ? fallbackText(seg.card) : seg.text;
    return { kind: 'text', text, duration_seconds: seg.durationSeconds };
  }
}

/**
 * A moved/deleted source file (machine switch) would otherwise surface as
 * raw ffmpeg stderr after a long wait — fail fast with a fixable message.
 */
async function assertVideosPresent(segments: ExportSegment[]): Promise<void> {
  const paths = [...new Set(
    segments.flatMap((s) => (isVideo(s) && isLocalPath(s.videoPath) ? [s.videoPath] : [])),
  )];
  const results = await Promise.all(paths.map((p) => probeVideoPath(p)));
  const gone = paths.find((_, i) => results[i].status !== "ok");
  if (gone) {
    throw new Error(
      `The video file for "${videoBasename(gone)}" can't be found — open the game and locate it.`,
    );
  }
}

function formatSeconds(s: number): string {
  const total = Math.max(0, Math.round(s));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

export interface ClipRangeFilter {
  /** Segments to render: every text card + clips inside their source. */
  kept: ExportSegment[];
  /** Clips dropped for starting past their source's end. */
  skipped: number;
  /** Human explanation naming the video and its length; null when skipped=0. */
  note: string | null;
}

/**
 * Drop clips whose window starts past the end of their source video. A coach
 * who imported only the first half still owns the first-half clips, so
 * out-of-range clips are skipped with a message, not a hard failure — callers
 * decide what "no clips left" means (that's the wrong-file case).
 *
 * Send-to-phone MUST filter with this BEFORE computing the reuse fingerprint:
 * the kept set is what actually renders, and folding it into the content key
 * means relinking the full recording later changes the key and forces a
 * fresh render instead of reusing a partial master.
 */
export async function dropClipsOutsideVideos(
  segments: ExportSegment[],
  preRoll: number,
  postRoll: number,
): Promise<ClipRangeFilter> {
  const paths = [...new Set(
    segments.flatMap((s) => (isVideo(s) && isLocalPath(s.videoPath) ? [s.videoPath] : [])),
  )];
  const durations = new Map(
    await Promise.all(
      paths.map(async (p): Promise<[string, number | null]> => [p, await probeVideoDuration(p)]),
    ),
  );

  let skipped = 0;
  const culprits: { path: string; duration: number }[] = [];
  const kept = segments.filter((seg) => {
    if (!isVideo(seg)) return true;
    const duration = durations.get(seg.videoPath);
    // Unknown duration → keep; the Rust-side size check backstops it.
    if (duration == null) return true;
    const bounds = videoBounds(seg, preRoll, postRoll);
    if (bounds === null) return true; // buildRustSegments drops these anyway
    const { start } = bounds;
    // Same epsilon as assertClipsWithinVideos: a clip "starting" in the
    // final quarter-second has no footage beyond its own fade.
    if (start < duration - 0.25) return true;
    skipped++;
    culprits.push({ path: seg.videoPath, duration });
    return false;
  });

  const blamed = culprits[0];
  const note = blamed
    ? `${skipped} ${skipped === 1 ? "clip falls" : "clips fall"} after ` +
      `"${videoBasename(blamed.path)}" ends (${formatSeconds(blamed.duration)}) — the video may ` +
      `only cover part of the game, so ${skipped === 1 ? "it was" : "they were"} left out.`
    : null;
  return { kept, skipped, note };
}

/**
 * A clip whose start lies past the end of its source renders zero frames:
 * ffmpeg still exits 0 and the MP4 muxer drops the empty tracks, so without
 * this check the failure surfaced as a cryptic concat error ("matches no
 * streams") after a long render. The usual cause is the wrong file linked
 * after a machine switch, or a bad sync point — name that fix. Unknown
 * durations are skipped: the Rust-side size check still backstops those.
 * Callers filter with dropClipsOutsideVideos first, so this firing means
 * the file changed underneath us mid-export.
 */
async function assertClipsWithinVideos(rustSegments: RustSegment[]): Promise<void> {
  const clips = rustSegments.filter((s) => s.kind === "clip");
  const paths = [...new Set(clips.map((c) => c.video_path))];
  const durations = new Map(
    await Promise.all(
      paths.map(async (p): Promise<[string, number | null]> => [p, await probeVideoDuration(p)]),
    ),
  );
  for (const [i, clip] of clips.entries()) {
    const duration = durations.get(clip.video_path);
    // Small epsilon: a clip "starting" in the final quarter-second is the
    // same symptom (fade alone outlasts the footage).
    if (duration != null && clip.start >= duration - 0.25) {
      throw new Error(
        `Clip ${i + 1} of ${clips.length} starts at ${formatSeconds(clip.start)}, but ` +
          `"${videoBasename(clip.video_path)}" is only ${formatSeconds(duration)} long. ` +
          `The video linked to this game may be the wrong file. Open the game ` +
          `and locate the right one, or set the tip-off again.`,
      );
    }
  }
}

async function buildRustSegments(
  segments: ExportSegment[],
  preRoll: number,
  postRoll: number,
  vertical: boolean,
): Promise<RustSegment[]> {
  for (const seg of segments) {
    if (isVideo(seg) && !isLocalPath(seg.videoPath) && !isCloudVideo(seg.videoPath))
      throw new Error("Export requires a local video file for every session.");
  }
  // What ffmpeg reads for each video: the path, or a cloud game's signed URL.
  const inputs = new Map<string, string>();
  for (const seg of segments) {
    if (isVideo(seg) && !inputs.has(seg.videoPath)) inputs.set(seg.videoPath, await resolveVideoInput(seg.videoPath));
  }
  const inputOf = (videoPath: string) => inputs.get(videoPath) ?? videoPath;

  const cards = new Map<ExportSegment, RustSegment>();
  for (const seg of segments) {
    if (seg.kind === 'text') cards.set(seg, await cardSegment(seg, vertical));
  }

  // The note pills, one drawing per distinct note. There is no Rust
  // fallback for a pill, and a bare render would be reused by Send to my
  // phone under the note's own key, so a note that can't be drawn stops the
  // export instead.
  const aspect: CardAspect = vertical ? "9:16" : "16:9";
  const captions = new Map<string, string>();
  for (const seg of segments) {
    const note = seg.kind === 'clip' ? seg.note?.trim() : seg.kind === 'range' ? seg.playlist?.note?.trim() : undefined;
    if (!note || captions.has(note)) continue;
    try {
      captions.set(note, await clipCaptionPngBase64(note, aspect));
    } catch (e) {
      console.warn("Note drawing failed", e);
      throw new Error("Couldn't draw the clip notes. Try the export again.");
    }
  }

  // Each clip's place in the video, cut into pieces where its drawings hold
  // a frame and where it plays slowly (clip-timeline.ts), with each
  // drawing painted once. Like a note, a drawing that can't be painted stops
  // the export: a render without it would be reused under its key.
  type Placed = { start: number; end: number; timeline: ReturnType<typeof segmentTimeline<ClipDrawing>>; drawn: DrawingPhase[][] };
  const placed = new Map<ExportSegment, Placed>();
  for (const seg of segments) {
    if (!isVideo(seg)) continue;
    const bounds = videoBounds(seg, preRoll, postRoll);
    if (bounds === null) continue;
    const { start, end } = bounds;
    // A highlight's slow motion eases in and out (its preview does the same); a playlist's switches as it always has.
    const timeline = segmentTimeline(seg.drawings ?? [], seg.slowMotion ?? [], start, end, { ease: seg.kind === 'range' && !seg.playlist });
    const drawn: DrawingPhase[][] = [];
    for (const w of timeline.windows) {
      try {
        // The crop window where the drawing's frame is: cxAt reads absolute keyframes.
        const cx = vertical ? cxAt(seg.cropKeyframes, w.drawing.t) : undefined;
        // A highlight's zoom where the frame is held enlarges the drawing with the picture.
        const zf = seg.kind === 'range' ? zoomAt(heldZooms(seg.zooms, start, end), w.drawing.t) : null;
        const zoom = zf && zf.z !== 1 ? { z: zf.z, ...zoomOffset(zf.z, zf.x, zf.y) } : undefined;
        drawn.push(await clipDrawingPhases(w.drawing.shapes, aspect, cx, w.to - w.from, drawingStep(w.drawing), zoom));
      } catch (e) {
        console.warn("Drawing failed", e);
        throw new Error("Couldn't draw the clip drawings. Try the export again.");
      }
    }
    placed.set(seg, { start, end, timeline, drawn });
  }

  const rustSegments: RustSegment[] = segments
    .map((seg): RustSegment | null => {
      if (seg.kind === 'text') return cards.get(seg) ?? null;
      if (seg.kind === 'image') return { kind: 'image', png_base64: seg.pngBase64, duration_seconds: seg.durationSeconds, ...(seg.unmarked ? { unmarked: true } : {}) };
      const at = placed.get(seg);
      if (!at) return null;
      const { start, end, timeline, drawn } = at;
      const note = seg.kind === 'clip' ? seg.note?.trim() : seg.playlist?.note?.trim();
      const png = note ? captions.get(note) : undefined;
      // Drawings while their frames hold, then the note for the whole
      // rendered clip, drawn last so it stays readable over a spotlight's dimming.
      const list: RustOverlay[] = [
        ...timeline.windows.flatMap((w, j) => drawingOverlays(w, drawn[j])),
        ...(png ? [{ png_base64: png, from_seconds: 0, to_seconds: timeline.duration }] : []),
        ...(seg.overlays ?? []).map((o) => ({
          png_base64: o.pngBase64,
          from_seconds: Math.max(0, o.from ?? 0),
          to_seconds: Math.min(timeline.duration, o.to ?? timeline.duration),
        })),
      ];
      const overlays = list.length > 0 ? { overlays: list } : {};
      // A stretch's own level; a playlist clip (and a stretch at full sound) sends what it always did.
      const level = seg.kind === 'range' && seg.volume !== undefined && seg.volume !== 1 ? { volume: seg.volume } : {};
      // A stretch's zooms, from its own start; none sends nothing (the argv stays as it was).
      const zoomList = seg.kind === 'range' ? segmentZooms(seg.zooms, start, end) : [];
      const zooms = zoomList.length > 0 ? { zooms: zoomList } : {};
      // A clip without drawings or slow motion sends exactly what it always did.
      const pieces =
        timeline.pieces.length > 0
          ? {
              pieces: timeline.pieces.map((p): RustPiece => ({
                from_seconds: p.from,
                to_seconds: p.to,
                speed: p.speed,
                ...(p.speedTo !== undefined ? { speed_to: p.speedTo } : {}),
                hold_seconds: p.hold,
                ...(p.muted ? { muted: true } : {}),
              })),
              // A highlight's slowed sound plays deeper, like a slowed record; a playlist's keeps its pitch.
              ...(seg.kind === 'range' && !seg.playlist && timeline.pieces.some((p) => p.speed !== 1 || (p.speedTo ?? 1) !== 1) ? { pitch_slow: true } : {}),
            }
          : {};
      if (vertical) {
        // Stored keyframe times are absolute video seconds; ffmpeg's crop
        // expression sees t from the seek point, so rebase onto the clip.
        return {
          kind: 'clip',
          video_path: inputOf(seg.videoPath),
          start,
          end,
          crop_keyframes: toSegmentKeyframes(seg.cropKeyframes, start, end),
          ...overlays,
          ...pieces,
          ...level,
          ...zooms,
        };
      }
      return { kind: 'clip', video_path: inputOf(seg.videoPath), start, end, ...overlays, ...pieces, ...level, ...zooms };
    })
    .filter((s): s is RustSegment => s !== null);

  if (rustSegments.length === 0) throw new Error("No segments with valid video times.");
  return rustSegments;
}

/**
 * Render the playlist to a specific path — no dialog. Used by the
 * "send to phone" flow, which renders into the temp dir before uploading.
 * Callers must run dropClipsOutsideVideos first (the send-to-phone dialog
 * does) — the kept set has to feed the reuse fingerprint too, so filtering
 * here would let the content key drift from what was rendered.
 */
export async function exportPlaylistToPath(
  segments: ExportSegment[],
  preRoll: number,
  postRoll: number,
  outputPath: string,
  watermark: boolean,
  vertical = false,
  opts?: ExportOptions,
): Promise<void> {
  await assertVideosPresent(segments);
  const rustSegments = await buildRustSegments(segments, preRoll, postRoll, vertical);
  await assertClipsWithinVideos(rustSegments);
  await invokeExportPlaylist(rustSegments, outputPath, watermark, vertical, opts);
}

/**
 * Returns the written file's path, or null when the user cancelled the save
 * dialog — so callers don't record the export as having happened.
 */
export async function exportPlaylist(
  segments: ExportSegment[],
  preRoll: number,
  postRoll: number,
  playlistName: string,
  watermark: boolean,
  vertical = false,
  opts?: ExportOptions,
): Promise<string | null> {
  await assertVideosPresent(segments);
  // Partial recordings are legitimate (first half only) — export what the
  // video covers and say what was left out; only zero coverage is an error.
  const { kept, skipped, note } = await dropClipsOutsideVideos(segments, preRoll, postRoll);
  if (!kept.some(isVideo)) {
    throw new Error(
      "None of the selected clips fall inside the linked video: it may be the wrong " +
        "file, or its tip-off may be off. Open the game to relink its video or set the tip-off again.",
    );
  }
  if (skipped > 0 && note) toast.warning(note, { duration: 8000 });
  const rustSegments = await buildRustSegments(kept, preRoll, postRoll, vertical);
  await assertClipsWithinVideos(rustSegments);

  const outputPath = await save({
    defaultPath: videoFileName(playlistName, { vertical }),
    filters: [{ name: "MP4 Video", extensions: ["mp4"] }],
  });
  if (!outputPath) return null; // user cancelled

  opts?.onPathChosen?.();
  await invokeExportPlaylist(rustSegments, outputPath, watermark, vertical, opts);
  return outputPath;
}

/**
 * Success feedback for "Save to computer" exports: a toast naming the file
 * with a jump straight to it in Finder/Explorer.
 */
export function notifyExportSuccess(outputPath: string): void {
  const fileName = outputPath.split(/[/\\]/).pop() ?? outputPath;
  toast.success("Video exported", {
    description: fileName,
    action: {
      label: "Show in folder",
      onClick: () => {
        revealItemInDir(outputPath).catch(() => {});
      },
    },
  });
}
