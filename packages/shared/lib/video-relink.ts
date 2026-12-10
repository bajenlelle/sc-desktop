/**
 * Bulk relink matching for missing match videos (the machine-switch flow):
 * the user points at a folder, the desktop app lists the video files inside,
 * and each missing match is matched to candidates by case-insensitive
 * filename — the same signal DaVinci Resolve and Lightroom relink on.
 * Exactly one candidate → confident auto-match; several files sharing the
 * name → ambiguous (user locates manually rather than us guessing); none →
 * unmatched. Pure and platform-free so it stays unit-testable.
 */

export interface MissingVideoRef {
  matchId: string;
  /** Basename of the dead path, e.g. "huddinge_aik.mp4". */
  fileName: string;
}

export interface VideoCandidate {
  /** Absolute path on this machine. */
  path: string;
  fileName: string;
}

export type RelinkMatch =
  | { matchId: string; fileName: string; outcome: "matched"; path: string }
  | { matchId: string; fileName: string; outcome: "ambiguous"; paths: string[] }
  | { matchId: string; fileName: string; outcome: "unmatched" };

export function matchMissingVideos(
  missing: MissingVideoRef[],
  candidates: VideoCandidate[],
): RelinkMatch[] {
  const byName = new Map<string, string[]>();
  for (const c of candidates) {
    const key = c.fileName.toLowerCase();
    const list = byName.get(key);
    if (list) list.push(c.path);
    else byName.set(key, [c.path]);
  }
  return missing.map((m) => {
    const paths = byName.get(m.fileName.toLowerCase()) ?? [];
    if (paths.length === 1) {
      return { matchId: m.matchId, fileName: m.fileName, outcome: "matched", path: paths[0] };
    }
    if (paths.length > 1) {
      return { matchId: m.matchId, fileName: m.fileName, outcome: "ambiguous", paths };
    }
    return { matchId: m.matchId, fileName: m.fileName, outcome: "unmatched" };
  });
}

/**
 * Where to look for one game's moved video before asking the coach (Premiere searches the old path's folders
 * first): the nearest folders above the old file, up to two levels, then ~/Movies. Never the home folder itself,
 * and nothing in Desktop, Documents or Downloads: the search starts without a click, and macOS asks before an
 * app reads those (on another Mac the app may never have been allowed). Deepest first, no duplicates. `home`
 * without a trailing slash; null when it isn't known.
 */
/** Home folders macOS asks about before an app reads them (TCC). */
const ASKS_FIRST = ["Desktop", "Documents", "Downloads", "Library"];

export function nearbyVideoFolders(oldPath: string, home: string | null): string[] {
  const out: string[] = [];
  const parts = oldPath.split("/").filter(Boolean);
  // The file's own folder, then one and two levels up.
  for (let up = 1; up <= 3 && parts.length - up > 0; up++) {
    const dir = `/${parts.slice(0, parts.length - up).join("/")}`;
    if (!home || !dir.startsWith(`${home}/`)) break;
    if (ASKS_FIRST.some((f) => dir === `${home}/${f}` || dir.startsWith(`${home}/${f}/`))) break;
    out.push(dir);
  }
  if (home) {
    const movies = `${home}/Movies`;
    if (!out.some((d) => movies === d || movies.startsWith(`${d}/`))) out.push(movies);
  }
  return out;
}

/** The home folder a macOS path sits under ("/Users/coach"), or null for anything else (Windows, a volume). */
export function homeOfPath(path: string): string | null {
  return /^\/Users\/[^/]+(?=\/)/.exec(path)?.[0] ?? null;
}

/** A file's folder for display: "~/Movies/Basket" under the home folder, the full folder elsewhere. */
export function displayFolder(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const dir = cut > 0 ? path.slice(0, cut) : path;
  const home = homeOfPath(path);
  return home && (dir === home || dir.startsWith(`${home}/`)) ? `~${dir.slice(home.length)}` : dir;
}
