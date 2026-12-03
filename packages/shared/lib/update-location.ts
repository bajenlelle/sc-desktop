/**
 * Whether the desktop app can replace itself where it runs. On a Mac an app
 * opened straight from Downloads, without being moved to Applications, runs
 * from a read-only copy macOS makes for it (App Translocation), and one opened
 * from its disk image runs from that read-only volume. Either way the updater
 * can't swap the app and fails with "Read-only file system (os error 30)"
 * (SCOUTABLE-DESKTOP-Q). Moving the app to Applications is the fix, so the
 * update card says that instead of offering an install that can only fail.
 */

/** Why the app can't update in place, or null when it can (as far as the path tells). */
export type UpdateLocationProblem = "translocated" | "disk-image";

/**
 * Reads the app's resource directory (Tauri's `resourceDir()`, inside the
 * `.app` on a Mac). A path under AppTranslocation is a read-only copy; an app
 * at the top of a mounted volume is one opened from its disk image. An app in
 * an Applications folder on another drive is fine.
 */
export function updateLocationProblem(resourceDir: string | null | undefined): UpdateLocationProblem | null {
  if (!resourceDir) return null;
  if (resourceDir.includes("/AppTranslocation/")) return "translocated";
  if (/^\/Volumes\/[^/]+\/[^/]+\.app\//.test(resourceDir)) return "disk-image";
  return null;
}

/** Whether an install failed because the app sits somewhere read-only. */
export function isReadOnlyInstallError(message: string | null | undefined): boolean {
  return !!message && /os error 30|read-only file system/i.test(message);
}

/** What the card tells a coach whose app can't replace itself. */
export const MOVE_TO_APPLICATIONS =
  "Move Scoutable to your Applications folder and open it from there to install updates.";
