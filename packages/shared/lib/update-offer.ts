/**
 * When the desktop's periodic update check may bring the sidebar's update
 * card back. Dismissing the card hides that version for the rest of the
 * session; a newer release brings it back. The startup check and a check the
 * coach asks for (Settings, the app menu) always show what they find, so they
 * don't go through here.
 */

/** How often the running app looks for a release. */
export const UPDATE_RECHECK_MS = 4 * 60 * 60_000;

/**
 * How often the running app asks whether a look is due. Asking costs no
 * request, and a short tick follows the wall clock, so a computer that slept
 * past the interval looks soon after it wakes.
 */
export const UPDATE_TICK_MS = 60_000;

/**
 * How long to wait before trying again after a look that didn't reach the
 * update server: after the first, second and every later failure in a row.
 * A computer that just woke often has no network yet, so the first try again
 * comes soon instead of four hours later.
 */
export const UPDATE_RETRY_MS: readonly number[] = [2 * 60_000, 10 * 60_000, 30 * 60_000];

/**
 * Whether the running app should look for a release now. Times are wall-clock
 * milliseconds (Date.now()): lastAttemptAt is the last look, lastOkAt the last
 * one that reached the server, failuresInRow how many failed since then.
 */
export function updateCheckDue(input: {
  now: number;
  lastAttemptAt: number | null;
  lastOkAt: number | null;
  failuresInRow: number;
}): boolean {
  if (input.lastAttemptAt === null) return true;
  if (input.failuresInRow > 0) {
    const wait = UPDATE_RETRY_MS[Math.min(input.failuresInRow, UPDATE_RETRY_MS.length) - 1];
    return input.now - input.lastAttemptAt >= wait;
  }
  return input.now - (input.lastOkAt ?? input.lastAttemptAt) >= UPDATE_RECHECK_MS;
}

/**
 * Orders two release versions ("1.10.0", "v1.9.2") by their numeric parts.
 * A part that isn't a number counts as 0, and a missing part as 0, so
 * "1.10" equals "1.10.0". Negative when a is older than b.
 */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) =>
    v
      .trim()
      .replace(/^v/i, "")
      .split(/[.+-]/)
      .map((p) => {
        const n = Number.parseInt(p, 10);
        return Number.isFinite(n) ? n : 0;
      });
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * Whether a release the periodic check found should show the card:
 * not while the card is already up (or an install is running), and not for
 * the version the coach dismissed or an older one.
 */
export function shouldOfferFoundUpdate(input: {
  found: string;
  showing: boolean;
  dismissed: string | null;
}): boolean {
  if (input.showing) return false;
  if (input.dismissed === null) return true;
  return compareVersions(input.found, input.dismissed) > 0;
}
