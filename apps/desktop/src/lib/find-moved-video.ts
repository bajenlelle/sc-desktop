import { invoke } from "@tauri-apps/api/core";
import { relinkVerdict } from "@scoutable/shared/lib/game-setup";
import { homeOfPath, matchMissingVideos, nearbyVideoFolders } from "@scoutable/shared/lib/video-relink";
import { probeVideo } from "@/lib/video-frames";
import { videoBasename } from "@/lib/video-probe";

/** A file found by name; `verified` when its length is the one the game was synced on. */
export interface MovedVideo {
  path: string;
  verified: boolean;
}

/**
 * A missing game video looked for where it most likely went before the coach is asked (Premiere and
 * Lightroom search the old path's folders first): the old folder and up to two above it inside the home
 * folder, then ~/Movies (shared lib/video-relink.ts nearbyVideoFolders), with the Rust `list_video_files`
 * scan the bulk relink uses. One file by the same name is an answer; none, or several, leaves it to the
 * coach. Folders that no longer exist are skipped. macOS only (the home folder is read from the path).
 *
 * Names repeat (GOPR0001.MP4, video.mp4), so when the length the game was synced on is known, a file of
 * another length is passed over, and one of the same length is `verified`: only then is it offered as the
 * page's main action.
 */
export async function findMovedVideo(oldPath: string, lengthS: number | null): Promise<MovedVideo | null> {
  const fileName = videoBasename(oldPath);
  const folders = nearbyVideoFolders(oldPath, homeOfPath(oldPath));
  for (const dir of folders) {
    let files: { path: string; file_name: string }[];
    try {
      files = await invoke<{ path: string; file_name: string }[]>("list_video_files", { dir });
    } catch {
      continue; // gone, or not a folder
    }
    const [hit] = matchMissingVideos(
      [{ matchId: "this", fileName }],
      files.filter((f) => f.path !== oldPath).map((f) => ({ path: f.path, fileName: f.file_name })),
    );
    if (hit.outcome === "ambiguous") return null;
    if (hit.outcome !== "matched") continue;
    if (lengthS === null) return { path: hit.path, verified: false };
    const found = await probeVideo(hit.path)
      .then((p) => (p.durationMs > 0 ? p.durationMs / 1000 : null))
      .catch(() => null);
    const verdict = relinkVerdict(lengthS, found);
    if (verdict.kind === "same") return { path: hit.path, verified: true };
    if (verdict.kind === "unknown") return { path: hit.path, verified: false };
  }
  return null;
}
