/**
 * Local video files are served over the custom `stream` protocol, whose
 * handler (src-tauri/src/lib.rs) caps every response at 4 MiB and answers
 * 206 with a Content-Range so the webview learns the total size and makes
 * proper range requests — Tauri's built-in asset:// buffered whole 7–8 GB
 * files into RAM.
 *
 * The URL form differs per OS, which is why this goes through Tauri rather
 * than string concatenation: `stream://localhost/…` on macOS, but
 * `http://stream.localhost/…` on Windows — the only form WebView2 routes to
 * a custom protocol. Hand-building `stream://` here is what left every
 * Windows video black (#66). Tauri percent-encodes the whole path, so the
 * Rust side strips the separator slash before decoding.
 *
 * A stored video is one of three things: a filesystem path, an http(s) URL,
 * or a cloud game's `cloud:<key>` (lib/cloud-video.ts), which plays and cuts
 * from a short-lived signed URL.
 */
import { convertFileSrc } from "@tauri-apps/api/core";
import { isCloudVideo } from "@scoutable/shared/lib/cloud-games";
import { signCloudVideo, useCloudVideoSrc } from "@/lib/cloud-video";

/** True for a stored filesystem path (macOS or Windows); false for an http(s) URL or a cloud game's video. */
export function isLocalPath(url: string): boolean {
  return !url.startsWith("http://") && !url.startsWith("https://") && !isCloudVideo(url);
}

export function streamFileSrc(localPath: string): string {
  return convertFileSrc(localPath, "stream");
}

/** What a <video> loads for a path or an http URL (a cloud video needs `resolveVideoSrc` or `useVideoSrc`). */
function directSrc(url: string): string {
  return isLocalPath(url) ? streamFileSrc(url) : url;
}

/** What a <video> loads for any stored video; a cloud game's is null until it is signed. */
export function useVideoSrc(videoUrl: string | null | undefined): string | null {
  return useCloudVideoSrc(videoUrl, directSrc);
}

/** What a <video> loads for any stored video, signing a cloud game's first. */
export function resolveVideoSrc(videoUrl: string): Promise<string> {
  return isCloudVideo(videoUrl) ? signCloudVideo(videoUrl) : Promise.resolve(directSrc(videoUrl));
}

/** What ffmpeg reads for any stored video: the path itself, or a URL (a cloud game's signed one). */
export function resolveVideoInput(videoUrl: string): Promise<string> {
  return isCloudVideo(videoUrl) ? signCloudVideo(videoUrl) : Promise.resolve(videoUrl);
}
